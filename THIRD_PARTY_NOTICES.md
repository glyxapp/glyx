# Third-party notices

Glyx is MIT licensed (see [LICENSE](LICENSE)). It is built on, ships with or reads data from the following work by others.

## Algorithms

- **Vietnamese lunar calendar** (`plugins/glyx.calendar/lunar.js`). Written for Glyx. New moons from Jean Meeus, *Astronomical Algorithms* (2nd ed., 1998), ch. 49. The Sun from the VSOP87 theory by P. Bretagnon and G. Francou (1988), Bureau des longitudes / IMCCE, truncated to 117 terms, with IAU 1980 nutation. ΔT from Espenak and Meeus (NASA) and IERS measurements. The calendar rules follow H. Aslaksen, *The Mathematics of the Chinese Calendar* (2010), and the time zones Decision 121-CP (1967) and the Vietnam Academy of Science and Technology. Checked against JPL's DE440 ephemeris and the Hong Kong Observatory tables. Details in [docs/lunar.md](docs/lunar.md).

## Data services

Widgets fetch data from these services when you add them. Their terms apply to that data.

| Service | Used by | Terms |
|---|---|---|
| [Open-Meteo](https://open-meteo.com/) | `glyx.weather`, `glyx.scene` | Data under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); the widget credits Open-Meteo. Free for non-commercial use, see [their terms](https://open-meteo.com/en/terms) |
| [ExchangeRate-API](https://www.exchangerate-api.com/) (open access, `open.er-api.com`) | `glyx.rates` | Attribution required; the widget credits "Rates By Exchange Rate API". The rates may not be redistributed, see [their terms](https://www.exchangerate-api.com/terms) |
| Yahoo Finance | `glyx.markets` | Not an official API; quotes are for personal information only, under [Yahoo's terms](https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html) |
| [DNSE](https://www.dnse.com.vn/) | `glyx.markets` (Vietnamese stocks) | Not an official API; market data for personal information only |
| [Hacker News API](https://github.com/HackerNews/API) | `glyx.hackernews` | Public API by Y Combinator |
| ESPN (`site.api.espn.com`) | `glyx.football` | Not an official API; fixtures and scores for personal information only, under [ESPN's terms](https://disneytermsofuse.com/) |
| [Cert Spotter API](https://sslmate.com/ct_search_api/) (SSLMate) and [crt.sh](https://crt.sh/) (Sectigo) | `glyx.certs` | Certificate transparency search; Cert Spotter allows 100 unauthenticated requests an hour, crt.sh is offered without guarantees |
| RDAP servers of the domain registries | `glyx.certs` | Public registration data, each registry's terms |
| [GamerPower API](https://www.gamerpower.com/api-read) | `glyx.free-games` | Free API; attribution required, the widget credits GamerPower and links to it |
| [GitHub REST API](https://docs.github.com/rest) | `glyx.releases` | [GitHub's terms](https://docs.github.com/site-policy/github-terms/github-terms-of-service) |
| News sites in the RSS catalog | `glyx.rss` | Each site's own terms; Glyx shows titles and links to the articles |
| [Wikipedia](https://www.wikipedia.org/) (On this day feed, featured feed, MediaWiki API) | `glyx.on-this-day`, `glyx.picture-of-the-day` | Text under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); the widget credits Wikipedia and links each entry to its article. Pictures from Wikimedia Commons carry their own licenses, shown with the author |
| [Bing homepage images](https://www.bing.com/) | `glyx.picture-of-the-day` | Not an official API; each picture is © its photographer or agency as Bing credits it, shown on the card, for personal viewing only |
| [NASA Astronomy Picture of the Day](https://science.nasa.gov/apod/) (feed on science.nasa.gov) | `glyx.picture-of-the-day` | Many pictures are copyrighted by their authors, credited on the card; NASA's own are public domain, see [NASA's media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) |
| Vietcombank exchange rates | `glyx.bank-rates` | Not an official API; published by the bank for reference, credited on the card |
| Public status pages (Statuspage, incident.io) | `glyx.status` | Each service's own status page; the widget links incidents to it |

## Word lists

The Vocabulary widget (`packages/cleon.vocab`) ships the first level of each language and downloads the rest as packs (docs/packs.md), both built by `tools/vocab/build.mjs` from the hand-written lists in `tools/vocab` and the full lists `tools/vocab/import.mjs` makes from these sources. The hand-written rows (meanings, Hán Việt, example sentences, pictures) are written for Glyx, and so are the Vietnamese meanings the dictionaries below lack (`tools/vocab/vi-extra`, most of the Japanese ones), written with a language model from each word, its reading and its source meaning. The word data is not under Glyx's MIT license: the English and Chinese packs, which carry CC BY-SA meanings and levels, are under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), and each pack lists its sources in its `manifest.json`.

| Source | Used for | License |
|---|---|---|
| The CEFR-J Wordlist Version 1.5, compiled by Yukio Tono, Tokyo University of Foreign Studies ([cefr-j.org](http://www.cefr-j.org/download.html)) | English A1–B2 words and levels | Free for research and commercial use with this citation |
| [Octanove Vocabulary Profile C1/C2](https://github.com/openlanguageprofiles/olp-en-cefrj) 1.0, Octanove Labs | English C1–C2 words and levels | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| [ipa-dict](https://github.com/open-dict-data/ipa-dict) (en_US) | English IPA | MIT |
| Vietnamese Wiktionary ([vi.wiktionary.org](https://vi.wiktionary.org/)), as extracted by [wiktextract](https://github.com/tatuylonen/wiktextract) ([kaikki.org](https://kaikki.org/)) | Vietnamese meanings and examples of English words, some of Japanese ones | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| [complete-hsk-vocabulary](https://github.com/drkameleon/complete-hsk-vocabulary), Yanis Zafirópulos, after the HSK 3.0 syllabus (2021) | Chinese words, levels, pinyin, parts of speech, measure words | MIT |
| [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict), MDBG | English meanings of Chinese words | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| [CVDICT](https://github.com/ph0ngp/CVDICT), Phong Phan | Vietnamese meanings of Chinese words | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| [hanviet-pinyin-wordlist](https://github.com/ph0ngp/hanviet-pinyin-wordlist), Phong Phan | Hán Việt readings | MIT |
| [Unicode Han Database (Unihan)](https://www.unicode.org/charts/unihan.html) 18.0, Unicode, Inc. | Old and traditional forms of characters, Hán Việt readings the list above lacks | [Unicode License V3](https://www.unicode.org/license.txt) |
| [open-anki-jlpt-decks](https://github.com/jamsinclair/open-anki-jlpt-decks), Jamie Sinclair, after the lists of [tanos.co.uk](https://www.tanos.co.uk/jlpt/) (Jonathan Waller, CC BY) | Japanese words, levels, readings and English meanings | MIT; the levels are unofficial, as the JLPT publishes no word list |
| [Fluent Emoji](https://github.com/microsoft/fluentui-emoji), Microsoft | The drawn pictures (flat and colour packs) | MIT |

## Driving theory questions

The Driving theory app (`packages/cleon.gplx`) ships the 600 questions, their answers and pictures of *600 câu hỏi dùng cho sát hạch lái xe cơ giới đường bộ*, compiled and published by the Cục Cảnh sát giao thông (Traffic Police Department), Bộ Công an, Hà Nội 2025, for the driving theory test, with the lists of letter 2262/CSGT-P5 of 7 May 2025 (the critical questions, and the questions of licences A1, A and B1). `tools/gplx/build.py` reads them from the Cục's PDF as published; they are reproduced as published, for study, and are not under Glyx's MIT license.

## Fonts

The skins ship these fonts in `sdk/fonts/` (Latin, Latin Extended and Vietnamese subsets, packaged by [Fontsource](https://fontsource.org/)). Each is under the [SIL Open Font License 1.1](https://openfontlicense.org/); the license text of each is next to it.

| Font | Copyright | Skin |
|---|---|---|
| [Inter](https://github.com/rsms/inter) | 2016 The Inter Project Authors | Paper, Liquid Glass |
| [Manrope](https://github.com/sharanda/manrope) | 2019 The Manrope Project Authors | Ocean, Aurora |
| [Chakra Petch](https://github.com/m4rc1e/Chakra-Petch) | 2018 The Chakra Petch Project Authors | Mission Control, Forge |
| [Orbitron](https://github.com/theleagueof/orbitron) | 2018 The Orbitron Project Authors | Mission Control |
| Share Tech Mono | 2012 Carrois Type Design, Ralph du Carrois, Reserved Font Name "Share" | Mission Control, Neon 84, PROJECT |
| [Outfit](https://github.com/Outfitio/Outfit-Fonts) | 2021 The Outfit Project Authors | Aurora |
| [Exo 2](https://github.com/googlefonts/Exo-2.0) | 2013 The Exo 2 Project Authors | Neon 84, PROJECT |
| Audiowide | 2012 Brian J. Bonislawsky DBA Astigmatic | Neon 84 |
| [Be Vietnam Pro](https://github.com/bettergui/BeVietnamPro) | 2021 The Be Vietnam Pro Project Authors | Lo-fi Café, Tết |
| [Space Mono](https://github.com/googlefonts/spacemono) | 2016 The Space Mono Project Authors | Lo-fi Café |
| [Saira Stencil One](https://github.com/Omnibus-Type/Saira) | 2019 The Saira Stencil Project Authors | Forge |
| [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) | 2020 The JetBrains Mono Project Authors | Forge, Phosphor |
| [Oxanium](https://github.com/sevmeyer/oxanium) | 2019 The Oxanium Project Authors | PROJECT |
| [Josefin Sans](https://github.com/googlefonts/josefinsans) | 2010 The Josefin Sans Project Authors | Hextech |
| [Cinzel](https://github.com/NDISCOVER/Cinzel) | 2020 The Cinzel Project Authors | Hextech |
| [Nunito](https://github.com/googlefonts/nunito) | 2014 The Nunito Project Authors | Mochi, Grove |
| [Fredoka](https://github.com/hafontia-zz/Fredoka) | 2016 The Fredoka Project Authors | Mochi |
| [Fraunces](https://github.com/undercasetype/Fraunces) | 2020 The Fraunces Project Authors | Grove |
| [Playfair Display](https://github.com/clauseggers/Playfair) | 2017 The Playfair Display Project Authors | Tết |
| [VT323](https://github.com/phoikoi/VT323) | 2011 The VT323 Project Authors | Phosphor |

## Pictures

| Pictures | Used by | License |
|---|---|---|
| The twelve zodiac animals from [Fluent Emoji](https://github.com/microsoft/fluentui-emoji) (Flat style), © Microsoft Corporation, unmodified | `glyx.calendar` (`zodiac/`) | MIT; the license text is next to them (`license-fluent-emoji.txt`) |

## Software

| Component | License |
|---|---|
| [Tauri](https://tauri.app/) and its plugins | MIT or Apache-2.0 |
| [Microsoft Edge WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) runtime | Part of Windows, under Microsoft's terms |
| Rust crates listed in `src-tauri/Cargo.lock` | Each crate's own license, mostly MIT or Apache-2.0, some ISC, BSD, Zlib, Unicode and MPL-2.0 (used unmodified). Their full texts are in [THIRD_PARTY_LICENSES.html](THIRD_PARTY_LICENSES.html), installed beside `glyx.exe`, generated from `src-tauri/about.toml` with `cargo about` |

Logos and names such as Claude, ChatGPT, Codex, Yahoo and GitHub belong to their owners. Glyx is not affiliated with them; the usage widgets draw a generic mark, not the vendors' logos.
