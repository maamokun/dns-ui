use proc_macro::TokenStream;
use quote::quote;
use std::fs;
use std::path::{Path, PathBuf};
use syn::parse::{Parse, ParseStream};
use syn::{parse_macro_input, LitStr, Token};

struct ServeDirArgs {
    mount_prefix: LitStr,
    dir_path: LitStr,
}

impl Parse for ServeDirArgs {
    fn parse(input: ParseStream) -> syn::Result<Self> {
        let mount_prefix: LitStr = input.parse()?;
        input.parse::<Token![,]>()?;
        let dir_path: LitStr = input.parse()?;
        if input.peek(Token![,]) {
            let _ = input.parse::<Token![,]>()?;
        }
        Ok(Self {
            mount_prefix,
            dir_path,
        })
    }
}

struct EmbeddedFile {
    /// Route path registered in Axum (e.g. "/assets/index-abc.js")
    route_path: String,
    /// Relative path inside dist (e.g. "assets/index-abc.js")
    rel_path: String,
    /// Canonical filesystem path passed to `include_bytes!`
    abs_path: String,
    /// Inferred MIME Content-Type
    content_type: &'static str,
    /// Cache-Control header value
    cache_control: &'static str,
    /// Strong ETag computed at compile time
    etag: String,
}

/// Embeds all files in a build output directory at compile time and returns an `axum::Router`
/// with automatic routes, MIME Content-Type, ETag (`304 Not Modified`), Cache-Control, and
/// SPA fallback to `index.html` when present.
///
/// # Example
/// ```ignore
/// let app = axum::Router::new()
///     .nest("/api", api_router)
///     .merge(serve_dir!("/", "../frontend/dist"));
/// ```
#[proc_macro]
pub fn serve_dir(input: TokenStream) -> TokenStream {
    let args = parse_macro_input!(input as ServeDirArgs);

    let mount_raw = args.mount_prefix.value();
    let dir_raw = args.dir_path.value();

    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").unwrap_or_else(|_| ".".to_string());
    let base_dir = PathBuf::from(&manifest_dir).join(&dir_raw);

    if !base_dir.exists() || !base_dir.is_dir() {
        let msg = format!(
            "serve_dir!: directory '{}' (resolved to '{}') does not exist. Build the frontend first (e.g. `pnpm --dir frontend build`).",
            dir_raw,
            base_dir.display()
        );
        return quote! { compile_error!(#msg); }.into();
    }

    let canonical_base = match fs::canonicalize(&base_dir) {
        Ok(p) => p,
        Err(err) => {
            let msg = format!(
                "serve_dir!: failed to canonicalize '{}': {}",
                base_dir.display(),
                err
            );
            return quote! { compile_error!(#msg); }.into();
        }
    };

    let mut files = Vec::new();
    if let Err(err) = collect_files(&canonical_base, &canonical_base, &mount_raw, &mut files) {
        let msg = format!(
            "serve_dir!: failed to walk directory '{}': {}",
            canonical_base.display(),
            err
        );
        return quote! { compile_error!(#msg); }.into();
    }

    // Sort deterministically so builds are reproducible
    files.sort_by(|a, b| a.route_path.cmp(&b.route_path));

    let normalized_mount = normalize_mount(&mount_raw);
    let index_file = files.iter().find(|f| f.rel_path == "index.html");

    let mut route_registrations = Vec::new();

    for f in &files {
        let route_path = &f.route_path;
        let abs_path = &f.abs_path;
        let content_type = f.content_type;
        let cache_control = f.cache_control;
        let etag = &f.etag;

        route_registrations.push(quote! {
            .route(
                #route_path,
                ::axum::routing::get(|headers: ::axum::http::HeaderMap| async move {
                    const BODY: &[u8] = include_bytes!(#abs_path);
                    serve_embedded_asset(headers, BODY, #content_type, #cache_control, #etag)
                }),
            )
        });
    }

    // If `index.html` exists:
    // 1) Serve it directly at the mount root ("/" or "/sub" + "/sub/")
    // 2) When mounted at "/", attach SPA fallback for non-"/api/*" paths (for TanStack Router history navigation)
    let mut index_root_routes = Vec::new();
    let mut spa_fallback = quote! {};

    if let Some(idx) = index_file {
        let abs_path = &idx.abs_path;
        let content_type = idx.content_type;
        let cache_control = idx.cache_control;
        let etag = &idx.etag;

        if normalized_mount == "/" {
            index_root_routes.push(quote! {
                .route(
                    "/",
                    ::axum::routing::get(|headers: ::axum::http::HeaderMap| async move {
                        const BODY: &[u8] = include_bytes!(#abs_path);
                        serve_embedded_asset(headers, BODY, #content_type, #cache_control, #etag)
                    }),
                )
            });

            spa_fallback = quote! {
                .fallback(|method: ::axum::http::Method, uri: ::axum::http::Uri, headers: ::axum::http::HeaderMap| async move {
                    if uri.path() == "/api" || uri.path().starts_with("/api/") {
                        return ::axum::response::IntoResponse::into_response(
                            ::axum::http::StatusCode::NOT_FOUND,
                        );
                    }
                    if method != ::axum::http::Method::GET && method != ::axum::http::Method::HEAD {
                        return ::axum::response::IntoResponse::into_response(
                            ::axum::http::StatusCode::METHOD_NOT_ALLOWED,
                        );
                    }
                    const BODY: &[u8] = include_bytes!(#abs_path);
                    serve_embedded_asset(headers, BODY, #content_type, #cache_control, #etag)
                })
            };
        } else {
            let mount_no_slash = normalized_mount.trim_end_matches('/');
            let mount_with_slash = format!("{}/", mount_no_slash);
            index_root_routes.push(quote! {
                .route(
                    #mount_no_slash,
                    ::axum::routing::get(|headers: ::axum::http::HeaderMap| async move {
                        const BODY: &[u8] = include_bytes!(#abs_path);
                        serve_embedded_asset(headers, BODY, #content_type, #cache_control, #etag)
                    }),
                )
                .route(
                    #mount_with_slash,
                    ::axum::routing::get(|headers: ::axum::http::HeaderMap| async move {
                        const BODY: &[u8] = include_bytes!(#abs_path);
                        serve_embedded_asset(headers, BODY, #content_type, #cache_control, #etag)
                    }),
                )
            });
        }
    }

    let expanded = quote! {
        {
            #[inline]
            fn serve_embedded_asset(
                req_headers: ::axum::http::HeaderMap,
                body: &'static [u8],
                content_type: &'static str,
                cache_control: &'static str,
                etag: &'static str,
            ) -> ::axum::response::Response {
                if let Some(inm) = req_headers
                    .get(::axum::http::header::IF_NONE_MATCH)
                    .and_then(|v| v.to_str().ok())
                {
                    if inm.trim() == etag || inm.trim() == "*" {
                        let mut resp = ::axum::response::IntoResponse::into_response(
                            ::axum::http::StatusCode::NOT_MODIFIED,
                        );
                        let h = resp.headers_mut();
                        h.insert(
                            ::axum::http::header::ETAG,
                            ::axum::http::HeaderValue::from_static(etag),
                        );
                        h.insert(
                            ::axum::http::header::CACHE_CONTROL,
                            ::axum::http::HeaderValue::from_static(cache_control),
                        );
                        return resp;
                    }
                }

                let mut resp = ::axum::response::IntoResponse::into_response(body);
                let h = resp.headers_mut();
                h.insert(
                    ::axum::http::header::CONTENT_TYPE,
                    ::axum::http::HeaderValue::from_static(content_type),
                );
                h.insert(
                    ::axum::http::header::CACHE_CONTROL,
                    ::axum::http::HeaderValue::from_static(cache_control),
                );
                h.insert(
                    ::axum::http::header::ETAG,
                    ::axum::http::HeaderValue::from_static(etag),
                );
                resp
            }

            ::axum::Router::new()
                #(#index_root_routes)*
                #(#route_registrations)*
                #spa_fallback
        }
    };

    expanded.into()
}

fn normalize_mount(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "/" {
        return "/".to_string();
    }
    let with_leading = if trimmed.starts_with('/') {
        trimmed.to_string()
    } else {
        format!("/{}", trimmed)
    };
    with_leading.trim_end_matches('/').to_string()
}

fn join_route(mount_raw: &str, rel_unix: &str) -> String {
    let mount = normalize_mount(mount_raw);
    if mount == "/" {
        format!("/{}", rel_unix)
    } else {
        format!("{}/{}", mount, rel_unix)
    }
}

fn collect_files(
    root: &Path,
    current: &Path,
    mount_raw: &str,
    out: &mut Vec<EmbeddedFile>,
) -> std::io::Result<()> {
    for entry in fs::read_dir(current)? {
        let entry = entry?;
        let path = entry.path();
        let file_type = entry.file_type()?;
        if file_type.is_dir() {
            collect_files(root, &path, mount_raw, out)?;
        } else if file_type.is_file() {
            let rel = path
                .strip_prefix(root)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
            let rel_unix = rel
                .components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/");

            let bytes = fs::read(&path)?;
            let etag = compute_etag(&bytes);
            let content_type = guess_mime(&path);
            let cache_control = if rel_unix.starts_with("assets/") {
                // Vite emits content-hashed filenames under assets/
                "public, max-age=31536000, immutable"
            } else {
                "no-cache"
            };

            out.push(EmbeddedFile {
                route_path: join_route(mount_raw, &rel_unix),
                rel_path: rel_unix,
                abs_path: path.to_string_lossy().into_owned(),
                content_type,
                cache_control,
                etag,
            });
        }
    }
    Ok(())
}

/// Computes a deterministic strong ETag (64-bit FNV-1a hex) at compile time.
fn compute_etag(bytes: &[u8]) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("\"{:016x}-{}\"", hash, bytes.len())
}

fn guess_mime(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("html") | Some("htm") => "text/html; charset=utf-8",
        Some("js") | Some("mjs") => "application/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("ico") => "image/x-icon",
        Some("woff") => "font/woff",
        Some("woff2") => "font/woff2",
        Some("ttf") => "font/ttf",
        Some("otf") => "font/otf",
        Some("wasm") => "application/wasm",
        Some("xml") => "application/xml; charset=utf-8",
        Some("txt") => "text/plain; charset=utf-8",
        Some("map") => "application/json; charset=utf-8",
        _ => "application/octet-stream",
    }
}
