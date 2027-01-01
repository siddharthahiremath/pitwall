"""The bar beside the tyre in the timing tower shows how worn that tyre is."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]


@pytest.mark.skipif(not shutil.which("node"), reason="requires Node")
def test_tower_bar_is_tyre_wear(tmp_path):
    shutil.copytree(ROOT / "static/js", tmp_path / "js", ignore=shutil.ignore_patterns("vendor", "three"))
    (tmp_path / "package.json").write_text('{"type":"module"}')
    out = subprocess.run(["node", "--input-type=module"], cwd=tmp_path, text=True, check=True, capture_output=True, input="""
globalThis.document ??= { addEventListener() {}, documentElement: { dataset: {} } };
const { towerRow } = await import("./js/ui/components.js");
const bar = (r) => (towerRow({ id: 1, owner: "a", ...r }).match(/<span class="bat.*?<\\/i>/) || [""])[0];
console.log(JSON.stringify([bar({ tyre: "soft", wear: 0.42, soc: 0.9 }), bar({ tyre: "hard", wear: 0 }), bar({ tyre: "wet", wear: 1.3 }), bar({})]));
""").stdout
    used, new, gone, none = json.loads(out)
    assert "tyre--S" in used and "width:42%" in used and "42% worn" in used
    assert "tyre--H" in new and "width:0%" in new
    assert "tyre--W" in gone and "width:100%" in gone
    assert none == ""          # the GRID view has no tyres
