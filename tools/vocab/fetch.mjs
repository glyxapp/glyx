// Downloads the sources of the Vocabulary packs into tools/vocab/sources (not committed), each at
// the version the packs were made from and checked against its SHA-256, so import.mjs gives the
// same lists on any computer. One is not pinned: the vi.wiktionary extract, which kaikki.org keeps
// only as its latest; a newer one is used with a warning that prints its hash.
// Usage: node tools/vocab/fetch.mjs [--art] [--no-words]
//   --art       also the Fluent Emoji pictures (a sparse git clone, ~150 MB), needed by build.mjs
//               for the picture packs
//   --no-words  not the word lists and dictionaries, which only import.mjs reads (base/*.tsv is
//               committed); release.yml runs it with --art --no-words
// A file already there is kept (and checked); delete it to download it again.
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, "sources");
const gh = (repo, sha, file) => `https://raw.githubusercontent.com/${repo}/${sha}/${file}`;

const CEFRJ = ["openlanguageprofiles/olp-en-cefrj", "d4e45b75b38f27b30dfc5c44d8c571aec7e7092f"];
const HSK = ["drkameleon/complete-hsk-vocabulary", "7ac65bf1a6387d35f1ade478906172a19311c7f9"];
const JLPT = ["jamsinclair/open-anki-jlpt-decks", "1ad66734417aca9dbcca6b2d5ee440cb13ab3ba0"];
const IPA = ["open-dict-data/ipa-dict", "972cd67dd5f96bc5660e28070cde26e3928abcd7"];
const CVDICT = ["ph0ngp/CVDICT", "c379d909e308343a247e51619f7839a2060a271c"];
const HANVIET = ["ph0ngp/hanviet-pinyin-wordlist", "b9923df92c8b55f013001390e37cddd35e986dc1"];
export const FLUENT = ["microsoft/fluentui-emoji", "1ffb34c752ecf5d402f04cfb4b392c77f57c54bc"];

// Each file with the SHA-256 of the copy the packs were made from (see SUMS), checked after a download
// and on a file already there.
const FILES = [
  ["cefrj/README.md", gh(...CEFRJ, "README.md")],
  ["cefrj/cefrj-vocabulary-profile-1.5.csv", gh(...CEFRJ, "cefrj-vocabulary-profile-1.5.csv")],
  ["cefrj/octanove-vocabulary-profile-c1c2-1.0.csv", gh(...CEFRJ, "octanove-vocabulary-profile-c1c2-1.0.csv")],
  ["hsk/LICENSE", gh(...HSK, "LICENSE")],
  ["hsk/README.md", gh(...HSK, "README.md")],
  ...[1, 2, 3, 4, 5, 6, 7].map((i) => [`hsk/hsk-${i}.min.json`, gh(...HSK, `wordlists/exclusive/new/${i}.min.json`)]),
  ["jlpt/LICENSE", gh(...JLPT, "LICENSE")],
  ["jlpt/README.md", gh(...JLPT, "README.md")],
  ...["n5", "n4", "n3", "n2", "n1"].map((l) => [`jlpt/${l}.csv`, gh(...JLPT, `src/${l}.csv`)]),
  ["ipa/LICENSE", gh(...IPA, "LICENSE")],
  ["ipa/en_US.txt", gh(...IPA, "data/en_US.txt")],
  ["cvdict/README.md", gh(...CVDICT, "README.md")],
  ["cvdict/CVDICT.u8", gh(...CVDICT, "CVDICT.u8")],
  ["hanviet/LICENSE", gh(...HANVIET, "LICENSE")],
  ["hanviet/hanviet.csv", gh(...HANVIET, "hanviet.csv")],
  // Unicode 18.0; extracted to unihan/x by this script.
  ["unihan/Unihan.zip", "https://www.unicode.org/Public/18.0.0/ucd/Unihan.zip"],
  // vi.wiktionary as extracted by wiktextract on 2026-10-30. NOT PINNED: kaikki.org keeps only the
  // latest extract at this address, so a later download is another file; its SHA-256 below is the
  // 2026-10-30 one, and a different file is kept with a warning that names its hash (see MOVING).
  ["wiktionary/vi-extract.jsonl.gz", "https://kaikki.org/dictionary/downloads/vi/vi-extract.jsonl.gz"],
];
const SUMS = {
  "cefrj/cefrj-vocabulary-profile-1.5.csv": "b0dd3c635f1c9a4fdf1490c7e5b7c48e8bbe55b652ad0c9860a95f98e10ae498",
  "cefrj/octanove-vocabulary-profile-c1c2-1.0.csv": "18c33a407f2f89f7b8de9671c6d45fe3ea0bce45e7d2d7dcaab48d73e0f7b380",
  "cefrj/README.md": "8b69f7366fa3c7be328cb9ba02ceb7b3725697f36125bb75b85131d664b5e359",
  "cvdict/CVDICT.u8": "4dde4b204193efa9c192d7f7daeab1bb579c8ccd7c41ed90d1b6caee22ba0948",
  "cvdict/README.md": "2bca2e89d327852beefaf3ab7aba1d977205ddc2918a5d20cc597b3f6f2ef9b5",
  "hanviet/hanviet.csv": "dd90d59db1265a47317477c9f741baeff7cb4dfed58d9a0c2be5f69b9ed14d66",
  "hanviet/LICENSE": "4c88b09e549ab516a6a7acb5b2091fb664dba39dd73e3530199c59783a819d25",
  "hsk/hsk-1.min.json": "cdb8560e6f9bd13ae74f7878f2992c3129c7c416e619525e48f40847771c1ce1",
  "hsk/hsk-2.min.json": "8eb7429f07045a68541bdb7471953f342b065245c0e8b62bdc2cac2ded043fa0",
  "hsk/hsk-3.min.json": "72253ac0b57fbcac45b76b1a34ed28ab3df57942bf7533e8c03870b7c8708226",
  "hsk/hsk-4.min.json": "16f0c1fb08b580ed5528c5c7b950637f67eaf913adc844fdf84647f37936a86c",
  "hsk/hsk-5.min.json": "50570d10168a2708b9b6b5f6cc5dbea266567b11b72c6a1541dea071b90dedb1",
  "hsk/hsk-6.min.json": "d8a4ab2234ecc682b64fc576cd7675c1ca0683c8160f25b0fe75d817ac25cdcc",
  "hsk/hsk-7.min.json": "d486d16ea14cb765708c019c5ebff279342fe1d73a0c613bae7dee5322fde08e",
  "hsk/LICENSE": "21094287f6e487f6978cf240c67603e4a0e9f341c6e732558d052feb44210c8f",
  "hsk/README.md": "54fae3f230116f2fe8fde3da24335d70b2d25c36486f9699a8c871326e96d014",
  "ipa/en_US.txt": "2af6f154a5c363275f052d1f85acedef38ed185ca9745aa4314be77f6b70de67",
  "ipa/LICENSE": "2c6a7e4c71f834a8fc0114fa4f65ca85e80bc4b4dc7ed08746963a09a7b0d177",
  "jlpt/LICENSE": "dfb9747630305cda572f2ed4f77586593ead9f886dc784ee3cd4e35a19acd9eb",
  "jlpt/n1.csv": "120911636c019899552aa6d7bd64b036ecef4bedfe272a744f75735c46aae5cd",
  "jlpt/n2.csv": "2d0f1ddd6222881cd9fc2ca701db74300af99b3f1f84d5ac3c18411c20f0c055",
  "jlpt/n3.csv": "ba071571d344e60b0e1fd11cd2e98a6aaa04515361653ca45147129460531297",
  "jlpt/n4.csv": "0e835f40a8d2a1f191d7aa499076002756fa099b95634758376f43c73793e9f6",
  "jlpt/n5.csv": "f89abc86b391c4f2b551bbf8910b0de6cd600973b3a9f8d98347513921929ebe",
  "jlpt/README.md": "cbfed420285d285aaa9e6fae64c4819d59719456627840f3ca52c07360ddb608",
  "unihan/Unihan.zip": "4c93ea9c1f636451729a840978f1667a53886af37ba854fdcce109721c63d43e",
  "wiktionary/vi-extract.jsonl.gz": "f2139c262f45cbe32dbc8e7478369fbc936ff6640deec0d2b6e7ad647d58f273",
};
// Files whose address moves on: a different hash is warned of, not refused.
const MOVING = new Set(["wiktionary/vi-extract.jsonl.gz"]);

const words = !process.argv.includes("--no-words");
const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
// A pinned file that is not the one the packs were made from stops the script; a moving one is
// kept, with its hash printed so a run can be told apart from another.
const check = (rel, buf) => {
  const got = sha256(buf);
  if (got === SUMS[rel]) return;
  const what = `${rel}: SHA-256 ${got}, not ${SUMS[rel]}`;
  if (!MOVING.has(rel)) throw new Error(`${what}; delete it and run again, or update fetch.mjs if the source moved on purpose`);
  console.warn(`warning: ${what}: kaikki.org has a newer extract than the packs were made from`);
};
for (const [rel, url] of words ? FILES : []) {
  const file = path.join(OUT, rel);
  if (fs.existsSync(file)) {
    check(rel, fs.readFileSync(file));
    continue;
  }
  process.stdout.write(`${rel} ... `);
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  // Checked before it is written, so a wrong file is not kept for the next run.
  check(rel, buf);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
  console.log(`${(buf.length / 1024).toFixed(0)} KB`);
}

// A zip unpacked by what the system has: GNU tar (Linux) reads no zip, and Windows may have no
// unzip, so Expand-Archive there and unzip elsewhere (macOS and most Linux have it).
function unzip(zip, dir) {
  if (process.platform === "win32") {
    const env = { ...process.env, GLYX_ZIP: zip, GLYX_DIR: dir };
    const ps = "Expand-Archive -Force -LiteralPath $env:GLYX_ZIP -DestinationPath $env:GLYX_DIR";
    execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { stdio: "inherit", env });
  } else execFileSync("unzip", ["-q", "-o", zip, "-d", dir], { stdio: "inherit" });
}

const unihan = path.join(OUT, "unihan/x");
if (words && !fs.existsSync(path.join(unihan, "Unihan_Variants.txt"))) {
  fs.mkdirSync(unihan, { recursive: true });
  unzip(path.join(OUT, "unihan/Unihan.zip"), unihan);
}

if (process.argv.includes("--art")) {
  const dir = path.join(OUT, "fluent-emoji");
  const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "inherit" });
  if (!fs.existsSync(path.join(dir, ".git"))) {
    fs.mkdirSync(dir, { recursive: true });
    git("init", "-q");
    git("remote", "add", "origin", `https://github.com/${FLUENT[0]}.git`);
    git("sparse-checkout", "init", "--no-cone");
    fs.writeFileSync(path.join(dir, ".git/info/sparse-checkout"), ["/LICENSE", "/README.md", "/assets/**/metadata.json", "/assets/**/Flat/*.svg", "/assets/**/Color/*.svg", ""].join("\n"));
  }
  git("fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", FLUENT[1]);
  git("checkout", "-q", FLUENT[1]);
}
