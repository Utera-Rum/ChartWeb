"""底固めのパターンの JS版（web/bottoms.js）が chartapp の bottoms/ と一致するかを調べるための正解データを作る。

chartapp の bottoms.detect_all（スコアの加点つき）と active/pick の結果を tests/bottoms_fixture.json に書く。tests/parity.html が読んで突き合わせる。
実際の足（bitbank）は、ここで一度だけ取って、足のデータごと fixture に入れる（テストは通信しない）。

使い方: <chartappの.venvのpython> tests/make_bottoms_fixture.py
        （chartapp の場所は環境変数 CHARTAPP_DIR で変えられる。既定は Z:\\UlteraProjects\\chartapp）
"""
import json
import os
import sys
from pathlib import Path

import numpy as np
import pandas as pd

CHARTAPP = Path(os.environ.get("CHARTAPP_DIR", r"Z:\UlteraProjects\chartapp"))
sys.path.insert(0, str(CHARTAPP))
import bottoms  # noqa: E402
import datafeed  # noqa: E402

OUT = Path(__file__).resolve().parent / "bottoms_fixture.json"
REAL = [("BTC/JPY", "4h", 1000), ("BTC/JPY", "1h", 1000), ("BTC/JPY", "1d", 1500), ("ETH/JPY", "1d", 1500), ("XRP/JPY", "4h", 1000),
        ("XRP/JPY", "1d", 1500), ("SOL/JPY", "4h", 1000), ("ASTR/JPY", "4h", 1000), ("DOGE/JPY", "1d", 1500), ("ADA/JPY", "1w", 400)]


def synthetic():
    """通信なしで作る足（形がはっきり出るもの＋ふつうの値動き）"""
    rng = np.random.default_rng(11)
    out = []
    for name, seed, n in (("random walk A", 1, 800), ("random walk B", 2, 800), ("random walk C", 3, 1200)):
        r = np.random.default_rng(seed)
        c = 1_000 * np.exp(np.cumsum(r.normal(0, 0.015, n)))
        o = np.concatenate([[c[0]], c[:-1]])
        h = np.maximum(o, c) * (1 + np.abs(r.normal(0, 0.006, n)))
        l = np.minimum(o, c) * (1 - np.abs(r.normal(0, 0.006, n)))
        v = np.abs(r.normal(100, 30, n))
        out.append((name, "1d", pd.DataFrame(dict(time=pd.date_range("2020-01-01", periods=n, freq="D", tz="UTC"), open=o, high=h, low=l, close=c, volume=v))))
    # W の形（ダブルボトム）と、ゆるやかな丸底
    x = np.arange(300)
    w = 100 + 20 * np.abs(np.sin(x / 30)) + np.where(x < 60, (60 - x) * 0.5, 0) + rng.normal(0, 0.6, 300)
    out.append(("W shape", "4h", _df(w, rng)))
    u = 100 + 0.004 * (np.arange(260) - 130) ** 2 + rng.normal(0, 0.8, 260)
    u = np.concatenate([np.linspace(190, 168, 40), u, np.linspace(u[-1], 200, 40)])
    out.append(("saucer", "1d", _df(u, rng)))
    return out


def _df(c, rng):
    n = len(c)
    o = np.concatenate([[c[0]], c[:-1]])
    h = np.maximum(o, c) + np.abs(rng.normal(0, 0.4, n))
    l = np.minimum(o, c) - np.abs(rng.normal(0, 0.4, n))
    v = np.abs(rng.normal(100, 30, n)) * np.where(np.arange(n) % 37 == 0, 3, 1)
    return pd.DataFrame(dict(time=pd.date_range("2021-01-01", periods=n, freq="4h", tz="UTC"), open=o, high=h, low=l, close=c, volume=v))


def real():
    out = []
    for sym, tf, n in REAL:
        try:
            df = datafeed.CcxtFeed("bitbank", sym, tf).history(n)
        except Exception as e:  # noqa: BLE001
            print("skip", sym, tf, e)
            continue
        out.append((f"bitbank {sym} {tf}", tf, df))
    return out


def num(x):
    return None if x is None else float(x)


def sig_json(g):
    return dict(kind=g.kind, state=g.state, startI=g.start_i, formingI=g.forming_i, formedI=g.formed_i, detectedI=g.detected_i, endedI=g.ended_i,
                targetHitI=g.target_hit_i, neckline=num(g.neckline), target=num(g.target), stop=num(g.stop), score=int(g.score), shape=g.shape,
                reasons=[[r[0], int(r[1]), r[2]] for r in g.reasons], shapeReasons=[[r[0], int(r[1]), r[2]] for r in g.shape_reasons],
                extras=[[int(e[0]), e[1], int(e[2]), e[3]] for e in g.extras],
                points=[[p.i, float(p.price), p.label] for p in g.points], lines=[[ln.i1, float(ln.p1), ln.i2, float(ln.p2), ln.role] for ln in g.lines],
                outline=[[int(i), float(p)] for i, p in g.outline])


def main():
    cases = []
    for name, tf, df in synthetic() + ([] if "--offline" in sys.argv else real()):
        df = df.reset_index(drop=True)
        sigs = bottoms.detect_all(df, tf=tf)
        n = len(df)
        checks = {}
        for li in sorted({n - 1, n - 60, n - 200, n // 2}):
            if li < 0:
                continue
            act = bottoms.active(sigs, li, 60, 3)
            checks[str(li)] = dict(active=[sigs.index(g) for g in act], scores=[g.score_at(li) for g in sigs], known=[g.known_at(li) for g in sigs])
        cases.append(dict(name=name, tf=tf,
                          candles=[dict(time=int(t.timestamp()), open=float(o), high=float(h), low=float(l), close=float(c), volume=float(v))
                                   for t, o, h, l, c, v in zip(df["time"], df["open"], df["high"], df["low"], df["close"], df["volume"])],
                          signals=[sig_json(g) for g in sigs], checks=checks))
    OUT.write_text(json.dumps({"cases": cases}, ensure_ascii=False), encoding="utf-8")
    print("wrote", OUT, OUT.stat().st_size, "bytes;", len(cases), "cases")
    for c in cases:
        kinds = {}
        for g in c["signals"]:
            kinds[g["kind"]] = kinds.get(g["kind"], 0) + 1
        print(" ", c["name"], len(c["candles"]), "bars", kinds)


if __name__ == "__main__":
    main()
