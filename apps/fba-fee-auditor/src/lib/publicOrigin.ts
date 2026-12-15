/**
 * The address people open this app at, for links in emails and sign-in
 * redirects. Behind a host's proxy the request's own URL is an internal one,
 * so APP_URL wins when it is set.
 */
export function publicOrigin(req: Request): string {
  return (process.env.APP_URL || new URL(req.url).origin).replace(/\/+$/, "");
}
