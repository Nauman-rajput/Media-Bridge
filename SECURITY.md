# Security Policy

Media Bridge takes security reports seriously. This document explains which versions receive security attention and how to report a vulnerability responsibly.

## Supported Versions

Security fixes are generally made against the latest version on the default branch. Older commits and unofficial forks may not receive fixes.

| Version | Security updates |
| --- | --- |
| Latest default branch | Supported |
| Older revisions | Not guaranteed |

## Reporting a Vulnerability

**Do not report exploitable vulnerabilities in a public GitHub issue, discussion, pull request, or social-media post.**

Use GitHub's **Report a vulnerability** option on the repository's Security tab to submit a private report when that feature is available. Include:

- A clear description and the affected version or commit.
- The impact and realistic attack scenario.
- Reproduction steps or a minimal proof of concept.
- Any suggested mitigation, if known.

If private vulnerability reporting is unavailable, contact the repository owner through their GitHub profile and ask for a private channel. Do not include exploit details in a public message.

Please allow reasonable time for investigation and a fix before making the issue public. We will acknowledge valid reports, investigate them, and coordinate disclosure where practical. There is no bug-bounty program or guaranteed response-time commitment.

## Deployment Security Notes

- Keep `config.json`, PINs, tokens, and other secrets out of Git. The example configuration is intended for sharing; real configuration is not.
- Keep `lanAccess` disabled unless network access is required. If enabled, use a strong, non-trivial PIN and restrict access with your firewall.
- Do not expose a public deployment until you have reviewed its authentication, CORS, host, and network settings. Public-server mode changes the trust boundary.
- Use HTTPS through a trusted reverse proxy or hosting platform when the service is accessed over the internet. The application server itself uses HTTP.
- Keep Node.js, FFmpeg, FFprobe, yt-dlp, the operating system, and deployment images updated.
- Only enter media URLs from sources you trust. Remote URL handling can create risks if an attacker can influence the server's outbound requests.
- Run the service with the least operating-system privileges needed. Do not run it as an administrator or root unless your environment requires it.

These notes are general precautions, not a security certification or guarantee that every deployment is safe.
