# Security policy

Glyx runs every widget in a sandbox, keeps tokens in Windows Credential Manager, installs packages and updates itself. A flaw in any of these matters, so please report it privately.

## Report a vulnerability

Use **[Report a vulnerability](https://github.com/glyxapp/glyx/security/advisories/new)** on this repository (GitHub's private vulnerability reporting). Only the maintainers see it. Please do not open a public issue, pull request or discussion for it.

Say what you found, how to reproduce it, the Glyx version (*Settings › About*) and Windows version, and what someone could do with it. A proof of concept helps.

You will get an answer within 7 days. Once it is fixed and released, you are credited in the advisory and the release notes unless you would rather not be.

## What counts

Anything that breaks a promise Glyx makes, for example:

- a widget or package reaching a host, a file or a feature its manifest does not declare, or another widget's data;
- a token or key leaving Windows Credential Manager, or showing up in `glyx.yml`, a backup, a log or a page;
- an import, template, `glyx://` link or package doing more than its summary showed before you confirmed;
- an update or a gallery package installed without a valid signature;
- sync data readable by the sync server or by a computer removed from the group.

The security model is described in [docs/DESIGN.en.md](docs/DESIGN.en.md) §12 (with the package model in §4), and what Glyx sends where in [PRIVACY.md](PRIVACY.md).

## Supported versions

Only the latest release gets fixes. Glyx updates itself when you click *Update & restart*.
