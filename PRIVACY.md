# Privacy

Media Bridge is designed to be self-hosted. The data handled by an installation depends on how it is configured, which media sources are used, and where it is hosted.

## Data Handled by the Application

- **Browser preferences and history:** the web interface stores application settings and viewing-history data in the browser's local storage. This data remains in that browser profile unless the browser or user clears it.
- **Media and subtitle content:** local files are selected by the user in the browser. Remote URLs and stream requests are sent to the Media Bridge server for processing or playback.
- **Authentication data:** when network authentication is enabled, the server processes the configured PIN and session information to control access.
- **Request logs:** request logging is enabled by default in the example configuration. The server may log request information to its process output. Set `logRequests` to `false` if you do not want application request logging.
- **Deployment logs:** hosting providers, reverse proxies, and operating systems may independently collect connection and diagnostic logs.

## Third-Party Services

Media Bridge may connect to remote media providers and use external tools such as FFmpeg, FFprobe, and yt-dlp. Those providers and tools operate under their own terms and privacy practices. Your server may make outbound requests to the media URLs you submit.

The project documentation does not claim that third-party providers retain no data or that every deployment has identical data practices.

## Network Exposure

By default, the example configuration keeps LAN access and public-server mode disabled. Enabling either changes who may be able to reach the service. Review [SECURITY.md](SECURITY.md) before exposing an installation to a network or the internet.

## Your Choices

- Keep the service on your own device or trusted network.
- Disable request logging with `logRequests: false` if appropriate.
- Clear the browser's site data to remove locally stored preferences and viewing history.
- Avoid submitting sensitive URLs or media sources to servers you do not control.
- Review the privacy policy of any hosting provider or media source you use.

## Scope

This document describes the application at a high level. It is not a legal privacy notice for every deployment. If you operate a hosted instance, you are responsible for providing any notices and meeting the legal requirements that apply to your users.
