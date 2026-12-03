# Security Policy

## Supported versions

Published `0.6.x` npm releases receive security fixes until a newer supported
minor release is available. Before publication, fixes target the latest commit
on `main`.

## Reporting

Use GitHub private vulnerability reporting for `ebarron/ux-guard`. Do not open
a public issue for an unpatched vulnerability. Include affected commits,
reproduction steps, impact, and any suggested mitigation.

You should receive an acknowledgement within seven days. No bounty or response
time is guaranteed.

## Security model

The CLI reads repository files and may invoke local Git. It does not send
telemetry or provide a privileged browser runner. Configuration, evidence,
repository files, and candidate artifacts are untrusted input.

`ux-guard review` is the only command that listens on a socket. It binds to
`127.0.0.1` and serves only its bundled page, script, and stylesheet. Token
and port are ephemeral by default. The explicit `--session-file` option
creates a mode-`0600`, current-user-owned file containing a 256-bit random
token and assigned port so a supervised restart can reuse the exact link.
Session files reject traversal, symbolic links, invalid schema, and permissive
file modes. Keep the file untracked and private; delete it to rotate the link.
The optional `--watch` source-development mode requires that private session,
closes only an older loopback server that proves possession of the same token,
and restarts one child after fingerprinted review UI or model source changes.
Default/package mode continues to serve one immutable startup snapshot.

API requests require the session token delivered in the printed link's URL
fragment, a loopback `Host` header
(rejecting DNS rebinding), a same-origin JSON request, and a bounded body.
Responses set a restrictive content security policy and forbid framing,
caching, and content sniffing. The app can save only unapproved review
artifacts; changing the active catalog requires the separate `review activate`
command. Treat the printed link and persistent session file like passwords.
Removing the token from the visible browser hash does not invalidate the
original private URL. Close review stops the socket; it does not delete an
explicit session file. In watch mode it also ends the supervisor, so an
intentional close cannot enter an automatic restart loop.

Reports can contain repository paths and source-derived names. Treat generated
output according to the consumer repository's sensitivity. Consumers should
install the public npm package and verify its registry provenance and GitHub
release checksums and attestations.
