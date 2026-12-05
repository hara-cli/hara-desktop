# Third-party notices

Hara Desktop includes an unmodified Herdr executable to provide local, terminal-native Codex and
Claude Code session relays.

- Project: Herdr
- Source: https://github.com/herdrdev/herdr
- Bundled version: 0.8.2
- License: Apache License 2.0

The Apache License 2.0 text is distributed in this application as `LICENSE`.

## Embedded Pi coding worker and MCP code

The bundled Hara Engine includes `@earendil-works/pi-coding-agent` 1.1.0 and its locked Pi SDK family.
The standalone Pi application, credentials and extensions are not activated. Pi MCP also includes
TypeScript Model Context Protocol SDK code. Full engine notices are available offline via `hara licenses`.

- Pi source: https://github.com/earendil-works/pi
- Pi copyright: Copyright (c) 2025 Mario Zechner
- MCP code copyright: Copyright (c) 2024 Anthropic, PBC
- License: MIT

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute,
sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial
portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES
OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Optional OpenCode (not preinstalled)

Pi is the only preinstalled Agent runtime. OpenCode, Codex and Claude Code native executables and
the Claude Agent SDK are not distributed in this package. Optional CLIs require a per-Workspace
approval and checksum-verified acquisition. The historical OpenCode notice below is retained for
the compatibility adapter source; it does not describe a bundled executable.

- Project: OpenCode
- Source: https://github.com/anomalyco/opencode
- Historical compatibility version: 1.18.32
- Source revision: 545f51d26cc39a907d2867492d498d9607ea5fa4
- Copyright (c) 2025 opencode
- License: MIT

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute,
sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial
portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES
OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Jev Chat Jarvis for macOS

The bundled Hara Engine includes a minimal, audited subset of Jev's macOS WeChat perception and
explicit-fill implementation for the local WeChat group Agent scene.

- Upstream: `jev-chat-jarvis-mac`
- Revision: `924273d6b0e09bcc011a591841b79d798f8ee0d3`
- Copyright: 2026 eatmoreduck
- License: MIT

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute,
sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial
portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES
OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## KaTeX (including CSS and WOFF2 fonts)

Hara Desktop bundles KaTeX (including its stylesheet and WOFF2 mathematical font files) to render
mathematical formulas offline inside a dedicated Web Worker with `trust: false` and DOMPurify
sanitization.

- Project: KaTeX
- Source: https://github.com/KaTeX/KaTeX
- Bundled version: 0.19.1
- Copyright (c) 2013-2020 Khan Academy and other contributors
- License: MIT

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
