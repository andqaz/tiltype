"""Собирает настольный TilType с единым Transformer для офлайн-инференса.

Упаковывает разрешённые ресурсы интерфейса, WASM-ядро, общий BPE и веса.
Проверяет размеры тензоров при экспорте; старые базы подсказок не входят в пакет.
"""

import argparse
import hashlib
import json
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

import torch
from corpus import OUTPUT, ROOT
from desktop_lexicon import ALPHABETS, build_lexicon
from select_threshold import select_threshold

RUNTIME = Path(__file__).parent / "runtime"
PLUGIN = ROOT / "plugin"
SCRIPTS = (
    "completion",
    "dictionaries",
    "layout-correction",
    "corrections",
    "document-replacement",
    "settings",
    "settings-toolbar",
    "caret-prefix",
    "punctuation",
    "proofing-document",
    "proofing-controller",
    "editor-command-queue",
    "format-selection",
    "format-font-picker",
    "format-highlight-palette",
    "format-controls",
    "format-toolbar",
    "inline-baseline",
    "personal-model",
    "inline-preview",
    "plugin",
)
EXPORTS = (
    "dialogue_address",
    "dialogue_count",
    "dialogue_scale",
    "weight_address",
    "weight_count",
    "logits_address",
    "snippet_address",
    "step",
    "detect",
)


def flat_weights(path):
    """Экспортирует fp16 в порядке полей, используемом decoder.c."""
    snapshot = torch.load(path, weights_only=True, map_location="cpu")
    if "adapter" in snapshot:
        raise ValueError("Desktop decoder does not yet support a language adapter")
    if snapshot["language"] != "shared":
        raise ValueError("Shared model required")
    keys = ["words.weight", "positions.weight"]
    for i in range(6):
        keys.extend(
            f"blocks.{i}.{k}"
            for k in (
                "norm1.weight",
                "norm1.bias",
                "qkv.weight",
                "out.weight",
                "norm2.weight",
                "norm2.bias",
                "ff.0.weight",
                "ff.0.bias",
                "ff.2.weight",
                "ff.2.bias",
            )
        )
    keys.extend(
        (
            "norm.weight",
            "norm.bias",
            "language_head.0.weight",
            "language_head.0.bias",
            "language_head.2.weight",
            "language_head.2.bias",
        )
    )
    if set(keys) != set(snapshot["weights"]):
        raise ValueError("Unsupported tensor layout")
    return b"".join(
        snapshot["weights"][k].numpy().astype("<f2").tobytes() for k in keys
    )


def build(model, zig, output, threshold=None, reserve_context=False):
    """Компилирует SIMD-ядро и атомарно записывает проверенный установочный архив."""
    snapshot = torch.load(model / "weights.pt", weights_only=True, map_location="cpu")
    width, heads, layers = snapshot.get("architecture", (256, 8, 6))
    if (
        (width, heads, layers) not in ((256, 8, 6), (384, 12, 6))
        or snapshot.get("window", 128) != 128
        or snapshot["vocab"] != 16384
    ):
        raise ValueError("Unsupported desktop architecture")
    if threshold is None:
        threshold = select_threshold(OUTPUT / "evaluation", model.parent.name)
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        stage = Path(tmp)
        obj = stage / "decoder.o"
        wasm = stage / "decoder.wasm"
        subprocess.run(
            [
                zig,
                "cc",
                "-target",
                "wasm32-freestanding",
                "-O3",
                f"-DW={width}",
                "-msimd128",
                "-ffast-math",
                "-c",
                RUNTIME / "decoder.c",
                "-o",
                obj,
            ],
            check=True,
        )
        subprocess.run(
            [
                zig,
                "wasm-ld",
                "--no-entry",
                "--export-memory",
                "--allow-undefined",
                *["--export=" + name for name in EXPORTS],
                obj,
                "-o",
                wasm,
            ],
            check=True,
        )
        package = stage / "writer.plugin"
        with ZipFile(package, "w", ZIP_DEFLATED, compresslevel=6) as z:
            for folder in ("resources", "translations"):
                for f in (PLUGIN / folder).rglob("*"):
                    if f.is_file():
                        z.write(f, f.relative_to(PLUGIN))
            for language in ALPHABETS:
                path = PLUGIN / "dictionaries" / (language + ".txt")
                z.writestr(path.relative_to(PLUGIN).as_posix(), "\n".join(path.read_text("utf8").splitlines()[:18000]) + "\n")
            for name in SCRIPTS + ("settings-dialog",):
                z.write(PLUGIN / "scripts" / (name + ".js"), "scripts/" + name + ".js")
            # Команды курсора сериализуются SDK в процесс редактора.
            caret = (
                (PLUGIN / "scripts/next-word.js")
                .read_text("utf8")
                .split("function readPredictionCaret()", 1)[1]
            )
            z.writestr(
                "scripts/writer-caret.js",
                "/* Команды чтения и вставки для Office API. */\nfunction readPredictionCaret()"
                + caret,
            )
            z.write(PLUGIN / "config.json", "config.json")
            z.write(ROOT / "LICENSE", "LICENSE")
            z.write(wasm, "runtime/decoder.wasm")
            z.writestr(
                "runtime/worker.js",
                "\n".join(
                    (RUNTIME / f).read_text("utf-8-sig")
                    for f in (
                        "tokenizer.js",
                        "word-completion.js",
                        "document-completion.js",
                        "russian-agreement.js",
                        "lexical-completion.js",
                        "corpus-next-word.js",
                        "reply-verb.js",
                        "turn-openings.js",
                        "spoken-context.js",
                        "dialogue-alternatives.js",
                        "dialogue-anchors.js",
                        "word-support.js",
                        "dialogue-language.js",
                        "dialogue-topics.js",
                        "household-words.js",
                        "business-words.js",
                        "document-reference.js",
                        "contract-payer.js",
                        "document-terms.js",
                        "contract-phrase.js",
                        "document-actions.js",
                        "office-context.js",
                        "everyday-words.js",
                        "next-word-context.js",
                        "russian-usage.js",
                        "conversation-choices.js",
                        "kazakh-agreement.js",
                        "kazakh-particles.js",
                        "kazakh-turn-choices.js",
                        "conversation-adapter.js",
                        "worker.js",
                    )
                ),
            )
            z.write(RUNTIME / "client.js", "runtime/client.js")
            z.write(model / "tokenizer.json", "models/tokenizer.json")
            weights = flat_weights(model / "weights.pt")
            z.writestr("models/writer.fp16", weights)
            weight_hash = hashlib.sha256(weights).hexdigest()
            for language in ALPHABETS:
                z.writestr(f"models/lexicon-{language}.json", build_lexicon(PLUGIN / "dictionaries", language, weight_hash))
            for notice in ("DICTIONARY-NOTICE.md", "TRAINING-NOTICE.md"):
                z.write(PLUGIN / notice, notice)
            for license_name in ("LeipzigCorpora.license", "Tatoeba.license", "OpenAssistant.license",
                                 "FrequencyWords.license", "Fluent-System-Icons-MIT.txt"):
                z.write(PLUGIN / "licenses" / license_name, "licenses/" + license_name)
            z.writestr(
                "models/config.json",
                json.dumps(
                    {
                        "threshold": threshold,
                        "reserveContext": reserve_context,
                        "documentCompletion": width == 384,
                    }
                ),
            )
            html = (PLUGIN / "index.html").read_text("utf8")
            lines = []
            for line in html.splitlines():
                if '<script defer src="' in line:
                    name = line.split('src="')[1].split('"')[0]
                    if name == "scripts/plugin.js":
                        lines.extend(
                            [
                                '  <script defer src="scripts/writer-caret.js"></script>',
                                '  <script defer src="runtime/client.js"></script>',
                            ]
                        )
                    if name not in {"scripts/" + n + ".js" for n in SCRIPTS}:
                        continue
                lines.append(line)
            for name, html in [
                ("index.html", "\n".join(lines)),
                ("settings.html", (PLUGIN / "settings.html").read_text("utf8")),
            ]:
                html = html.replace("<html ", '<html data-writer="shared" ').replace(
                    "https://onlyoffice.github.io/sdkjs-plugins/v1/", "../v1/"
                )
                if width == 384:
                    html = html.replace(
                        'data-writer="shared"',
                        'data-writer="shared" data-compact="true"',
                    )
                if name == "settings.html":
                    html = html.replace(
                        "</head>",
                        "<style>label:has(#spelling),label:has(#proofing),label:has(#prediction-mode),[data-text=detail]{display:none!important}</style></head>",
                    )
                z.writestr(name, html)
        with ZipFile(package) as z:
            if z.testzip():
                raise ValueError("Invalid archive")
        package.replace(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", type=Path)
    parser.add_argument("--zig", default="zig")
    parser.add_argument(
        "--output", type=Path, default=ROOT / "dist/tiltype-ai-model.plugin"
    )
    parser.add_argument("--threshold", type=float)
    parser.add_argument("--reserve-context", action="store_true")
    args = parser.parse_args()
    if args.model is None:
        args.model = ROOT / "dist/release-1.8.1/shared"
        args.reserve_context = True
        if args.threshold is None:
            args.threshold = 0.12
    build(args.model, args.zig, args.output, args.threshold, args.reserve_context)
