# Support

Use the channel that best matches the problem.

## Bug Reports

Open a GitHub issue using the Bug Report template. Include:

- Operating system and version.
- Node.js version (`node --version`).
- Media Bridge version or commit.
- Steps to reproduce and expected versus actual behavior.
- Relevant, redacted terminal output.

Do not attach private configuration files, PINs, access tokens, personal media, or unredacted network details.

## Feature Requests

Open an issue using the Feature Request template. Explain the use case, expected behavior, and any alternatives you have considered.

## Troubleshooting

- Confirm Node.js 22 or newer is installed.
- Confirm FFmpeg and FFprobe are available when using compatible transcoding.
- Confirm yt-dlp is installed for supported online video sources.
- Check that the configured port is available and permitted by your firewall.
- For LAN access, ensure both devices are on the same network and review the `lanAccess` and PIN settings.
- For public deployments, review the deployment provider's logs and configuration. Do not publish secrets when sharing logs.

## Security Issues

Do not use public issues for vulnerabilities. Follow [SECURITY.md](SECURITY.md).

## Response Expectations

This is a community project maintained on a best-effort basis. Support, response times, and fixes are not guaranteed.
