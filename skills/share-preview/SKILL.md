---
name: share-preview
description: Publish a local static prototype to a live Peekaboop URL. Invoke with /share-preview or /share-preview my-demo.
argument-hint: "[slug|keep|rotate|delete]"
disable-model-invocation: true
---

# Share a Peekaboop preview

The user's machine does not need to stay on after a successful publish. You do not have permission to touch the site bytes yourself.

Do not read the site files. Do not zip them. Do not upload them. Do not call curl, fetch, or any HTTP client against the Peekaboop API. The `peekaboop` MCP server is the only component with filesystem access. Call its tools and show the user what they return.

The tool names are `publish`, `keep_site`, `rotate_token`, and `delete_site`.

## Choose the tool

`$ARGUMENTS` is the text the user typed after `/share-preview` (also available as `/peekaboop:share-preview`).

- Empty: call `publish` with no arguments. That discovers the site and, when `peekaboop.json` already has a slug, republishes it at the same URL.
- `keep`, "keep it up", "leave it up", or a request to hold the link longer without a new upload: call `keep_site`. Do not call `publish`.
- `rotate`, or a request to rotate the token: call `rotate_token`. Do not call `publish`.
- `delete`, or a request to delete the site: call `delete_site`. Do not call `publish`.
- Anything else: call `publish` with `slug` set to that text. A preferred slug is only a hint for a new site. The server appends a random suffix, so `my-demo` becomes a URL like `https://my-demo-7f3k.peekaboop.page`.

Pass `path` only when the user named a file or directory inside the project. Do not pass `..`, an absolute path, a drive letter, a dotfile, or a symlink. `.well-known/` is the only dotfile path the tool accepts. v1 does not honour `.gitignore`, so do not rely on it to keep a file out of the upload.

## After publish

Tell the user the URL, the Panel line when the tool prints one, the time the link is open until, and whether the outcome was `created` or `replaced`. A link goes quiet only after 72 hours without a keep. The panel opens the same preview in a device frame on a wider screen. A phone opens the plain URL. If the tool output includes a notice, show that notice too.

- `created` is a new site. After 72 hours without keep, the link goes quiet. Keeping it brings the same link back. Tell the user the open-until time and the ends-for-good time. They can say "keep it up" and you call `keep_site`. Each keep gives 14 more days, up to 90 days from the first publish. The link then ends for good.
- `replaced` is a new version of the existing site. The URL does not change. A link that was already kept up stays kept up.
- The token is stored in `~/.config/peekaboop/tokens.json` (or `$XDG_CONFIG_HOME/peekaboop/tokens.json`), or taken from `PEEKABOOP_TOKEN` when that variable is set. `PEEKABOOP_TOKEN` overrides the token file for republish, keep, rotate, and delete. It is never written into the project. Do not read the token file. Do not run `peekaboop token` in order to paste the token into the chat. Do not copy the token into `peekaboop.json`, a commit, or `.gitignore`.
- `peekaboop.json` contains only `{ "slug": "..." }`. It is meant to be committed so teammates publish to the same URL. Do not edit `.gitignore` to hide it. Do not add a token to it.

If the tool returns several publish targets, call `publish` again with `path` set to the one the user wants. If they did not say, ask them. Do not pick one by reading the files, and do not zip a candidate yourself.

## Republish, rotate, delete

- Republish: call `publish` with no new slug. The slug in `peekaboop.json` is sent back to the server and the URL stays the same. Pass `keep: true` only when the user is publishing and also asks to keep it up.
- Keep: call `keep_site`. Tell the user the link stays up until the ends-for-good time. Each keep gives 14 more days, up to 90 days from the first publish. Do not upload the files yourself.
- Rotate: call `rotate_token`. The tool stores the new token and does not return it. Tell the user to print it on their machine with `peekaboop token` if they need to update `PEEKABOOP_TOKEN` or give it to a teammate. Do not run that command yourself. If `PEEKABOOP_TOKEN` is set, it keeps overriding the token file until they update the variable.
- Delete: call `delete_site`. That removes the remote site and the local slug record when it points at the same site.

## Errors

Relay the tool error. Do not work around it by uploading the files another way.

- `token_required`: no token is available for the slug in `peekaboop.json`. Get the token from whoever published first, set `PEEKABOOP_TOKEN`, or delete `peekaboop.json` to publish a new site. Do not invent a token. A token left inside `peekaboop.json` is ignored. A failed publish leaves that file and the token file unchanged.
- `invalid_token`: the token was rejected. Get the current token from whoever published first, set `PEEKABOOP_TOKEN`, or delete `peekaboop.json` to publish a new site.
- `site_expired`: the link has ended and that URL cannot come back. `delete_site` removes the local record and reports that the link had already ended. Then `publish` again for a new URL. Do not ask the user to delete `peekaboop.json` a second time. After 72 hours without keep, the link goes quiet. Keeping it brings the same link back: call `keep_site`, or `publish` again with the saved token.
- `too_many_kept`: this address already has 5 links kept up. Delete one with `delete_site`, then keep another. The status is 409.
- `unavailable`: keeping is unavailable. Publish without keep. That link lasts 72 hours. The status is 503.
- `too_large` / `too_many_files`: the site is over the limit (500 files, 25 MB zipped, 50 MB unpacked). Ask the user what to remove, then call `publish` again. Do not trim the files yourself by zipping a subset outside the tool.
- `rate_limited`: too many attempts from this address. The limit is 10 per minute. Wait and call the same tool once more. This applies to publish, keep, rotate, and delete.
- `ambiguous_target`: this is not a failed upload. Call `publish` again with `path`.

If the peekaboop MCP server is not connected, say so and stop. Do not publish by any other means.
