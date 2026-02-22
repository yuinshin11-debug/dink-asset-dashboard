"use client";

import React, { useEffect, useMemo, useState } from "react";

const SHEET_ID = "1aAsm292F4HpNdNfgVI76xLEi-EXyTquIKF3JkmerHBQ";
const DETAIL_SHEET = "MonthlyDetail";

// ✅ 부동산 카테고리명(시트의 category 값과 동일하게)
const REAL_ESTATE_CATEGORY = "부동산";
const GOAL_NET = 1_000_000_000; // 목표 순자산 10억
type Row = Record<string, string>;

function sheetCsvUrl(sheetName: string) {
  return `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(
    sheetName
  )}`;
}

// 2025-9 → 2025-09
function normalizeMonth(m: string) {
  const s = (m ?? "").trim();
  const match = s.match(/^(\d{4})[-./]?(\d{1,2})$/);
  if (!match) return s;
  const y = match[1];
  const mm = String(Number(match[2])).padStart(2, "0");
  return `${y}-${mm}`;
}

function parseCsv(csvText: string): Row[] {
  const rows: string[][] = [];
  let cur = "";
  let inQuotes = false;
  const line: string[] = [];

  const pushCell = () => {
    line.push(cur);
    cur = "";
  };
  const pushLine = () => {
    if (line.length > 0 && !(line.length === 1 && line[0].trim() === "")) rows.push([...line]);
    line.length = 0;
  };

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];

    if (ch === '"' && inQuotes && next === '"') {
      cur += '"';
      i++;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === "," && !inQuotes) {
      pushCell();
      continue;
    }
    if ((ch === "\n" || ch === "\r") && !inQuotes) {
      if (ch === "\r" && next === "\n") i++;
      pushCell();
      pushLine();
      continue;
    }
    cur += ch;
  }
  pushCell();
  pushLine();

  if (rows.length === 0) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => {
    const obj: Row = {};
    headers.forEach((h, idx) => (obj[h] = (r[idx] ?? "").trim()));
    return obj;
  });
}

async function fetchSheet(sheetName: string): Promise<Row[]> {
  const res = await fetch(sheetCsvUrl(sheetName), { cache: "no-store" });
  if (!res.ok) throw new Error(`${sheetName} 불러오기 실패 (${res.status})`);
  const csv = await res.text();
  return parseCsv(csv);
}

function num(v: string | undefined): number {
  if (!v) return 0;
  const n = Number(String(v).replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : 0;
}

function fmtWon(n: number) {
  if (!Number.isFinite(n)) return "-";
  return `${Math.round(n).toLocaleString("ko-KR")}원`;
}

function fmtPctRatio(n: number) {
  if (!Number.isFinite(n)) return "-";
  return `${(n * 100).toFixed(1)}%`;
}

function fmtWonShort(n: number) {
  if (!Number.isFinite(n)) return "-";
  const abs = Math.abs(n);

  if (abs >= 100_000_000) {
    const v = n / 100_000_000;
    return `${v.toFixed(Math.abs(v) >= 10 ? 0 : 1)}억`;
  }
  if (abs >= 10_000_000) {
    const v = n / 10_000_000;
    return `${v.toFixed(Math.abs(v) >= 10 ? 0 : 1)}천만`;
  }
  if (abs >= 10_000) {
    const v = n / 10_000;
    return `${v.toFixed(Math.abs(v) >= 10 ? 0 : 1)}만`;
  }
  return fmtWon(n);
}

type Detail = {
  month: string;
  category: string;
  item: string;
  type: "asset" | "debt" | string;
  amount: number;
};

type Summary = {
  month: string;
  totalAsset: number;
  totalDebt: number;
  net: number;
  netChange: number;
  netChangePct: number;
  debtRatio: number;
};

function groupByMonth(details: Detail[]): Summary[] {
  const byMonth = new Map<string, { asset: number; debt: number }>();

  for (const d of details) {
    if (!d.month) continue;
    const cur = byMonth.get(d.month) ?? { asset: 0, debt: 0 };
    if (String(d.type).toLowerCase() === "debt") cur.debt += d.amount;
    else cur.asset += d.amount;
    byMonth.set(d.month, cur);
  }

  const months = Array.from(byMonth.keys()).sort();
  const out: Summary[] = [];

  for (let i = 0; i < months.length; i++) {
    const m = months[i];
    const v = byMonth.get(m)!;
    const net = v.asset - v.debt;

    const prev = out[i - 1];
    const netChange = prev ? net - prev.net : 0;
    const netChangePct = prev && prev.net !== 0 ? netChange / prev.net : 0;
    const debtRatio = v.asset !== 0 ? v.debt / v.asset : 0;

    out.push({
      month: m,
      totalAsset: v.asset,
      totalDebt: v.debt,
      net,
      netChange,
      netChangePct,
      debtRatio,
    });
  }
  return out;
}

function prevMonth(months: string[], selected: string) {
  const idx = months.indexOf(selected);
  if (idx <= 0) return "";
  return months[idx - 1];
}

// 작은 카테고리 합치기(트리맵 쪼개짐 방지)
function squashSmallCategories(rows: { name: string; value: number }[], minPct: number) {
  const total = rows.reduce((a, b) => a + b.value, 0) || 1;
  const big: { name: string; value: number }[] = [];
  let other = 0;

  for (const r of rows) {
    const pct = r.value / total;
    if (pct < minPct) other += r.value;
    else big.push({ name: r.name, value: r.value });
  }
  if (other > 0) big.push({ name: "기타", value: other });
  big.sort((a, b) => b.value - a.value);
  return big;
}

export default function Page() {
  const [detailRows, setDetailRows] = useState<Detail[] | null>(null);
  const [err, setErr] = useState<string>("");

  useEffect(() => {
    (async () => {
      try {
        setErr("");
        const raw = await fetchSheet(DETAIL_SHEET);

        const details: Detail[] = raw
          .map((r) => ({
            month: normalizeMonth((r["month"] ?? "").trim()),
            category: (r["category"] ?? "").trim(),
            item: (r["item"] ?? "").trim(),
            type: (r["type"] ?? "").trim(),
            amount: num(r["amount"]),
          }))
          .filter((x) => x.month && x.item);

        setDetailRows(details);
      } catch (e: any) {
        setErr(e?.message ?? "알 수 없는 오류");
      }
    })();
  }, []);

  const computed = useMemo(() => {
    const details = detailRows ?? [];
    const summary = groupByMonth(details);
    const months = summary.map((s) => s.month);
    return { details, summary, months };
  }, [detailRows]);

  const [selectedMonth, setSelectedMonth] = useState<string>("");

  useEffect(() => {
    if (!selectedMonth && computed.months.length > 0) {
      setSelectedMonth(computed.months[computed.months.length - 1]);
    }
  }, [computed.months, selectedMonth]);

  const selected = useMemo(() => {
    if (!selectedMonth) return null;
    return computed.summary.find((s) => s.month === selectedMonth) ?? null;
  }, [computed.summary, selectedMonth]);

  const prev = useMemo(() => {
    if (!selectedMonth) return null;
    const pm = prevMonth(computed.months, selectedMonth);
    if (!pm) return null;
    return computed.summary.find((s) => s.month === pm) ?? null;
  }, [computed.summary, computed.months, selectedMonth]);

  const itemChanges = useMemo(() => {
    if (!selectedMonth) return [];
    const pm = prevMonth(computed.months, selectedMonth);

    const thisMap = new Map<string, number>();
    const prevMap = new Map<string, number>();

    for (const d of computed.details) {
      if (d.month === selectedMonth) thisMap.set(d.item, (thisMap.get(d.item) ?? 0) + d.amount);
      if (pm && d.month === pm) prevMap.set(d.item, (prevMap.get(d.item) ?? 0) + d.amount);
    }

    const items = Array.from(
      new Set([
        ...Array.from(thisMap.keys()),
        ...Array.from(prevMap.keys()),
      ])
    );    const rows = items.map((item) => {
      const a = thisMap.get(item) ?? 0;
      const b = prevMap.get(item) ?? 0;
      const diff = a - b;
      const pct = b !== 0 ? diff / b : 0;
      return { item, thisAmount: a, prevAmount: b, diff, pct };
    });

    rows.sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff));
    return rows;
  }, [computed.details, computed.months, selectedMonth]);

  const topUp = itemChanges
    .filter((r) => r.diff > 0)
    .sort((a, b) => b.diff - a.diff)
    .slice(0, 5);

  const topDown = itemChanges
    .filter((r) => r.diff < 0)
    .sort((a, b) => a.diff - b.diff)
    .slice(0, 5);

  /**
   * ✅ 핵심: “카테고리별 순자산” 트리맵
   * - 자산: 그대로 카테고리별 합산
   * - 부채: 전부 부동산 부채로 보고, 부동산 카테고리에서 차감
   * - 트리맵에는 부채 카테고리를 따로 만들지 않음
   */
  const netCategoryTreemap = useMemo(() => {
    if (!selectedMonth) return { rows: [], totalNet: 0, reNet: 0, reDebt: 0 };

    const map = new Map<string, number>(); // category -> asset sum
    let realEstateDebt = 0;

    for (const d of computed.details) {
      if (d.month !== selectedMonth) continue;

      const t = String(d.type).toLowerCase();
      if (t === "debt") {
        // 부채는 전부 부동산 부채로 간주
        realEstateDebt += d.amount;
        continue;
      }

      const cat = d.category || "기타";
      map.set(cat, (map.get(cat) ?? 0) + d.amount);
    }

    const reAsset = map.get(REAL_ESTATE_CATEGORY) ?? 0;
    const reNet = reAsset - realEstateDebt;

    // 부동산 순자산으로 덮어쓰기
    map.set(REAL_ESTATE_CATEGORY, reNet);

    // 순자산 트리맵은 “음수”가 나오면 시각화가 애매해져서 0으로 바꿔줌(부동산 대출이 더 큰 극단 케이스 방지)
    const rowsRaw = Array.from(map.entries())
      .map(([name, value]) => ({ name, value: Math.max(0, value) }))
      .filter((r) => r.value > 0)
      .sort((a, b) => b.value - a.value);

    const rows = squashSmallCategories(rowsRaw, 0.02); // 2% 미만 → 기타
    const totalNet = rows.reduce((a, b) => a + b.value, 0);

    return { rows, totalNet, reNet, reDebt: realEstateDebt };
  }, [computed.details, selectedMonth]);

  return (
    <main style={styles.page}>
      <header style={styles.header}>
        <div>
          <div style={styles.title}>목표는 동반퇴사 자산 대시보드</div>
          <div style={styles.sub}>월 1회 입력 · 항목별 증감/증감률 자동</div>
        </div>
        <div style={styles.badge}>Sheets → Web</div>
      </header>

      {err ? (
        <div style={styles.errorBox}>
          <b>에러</b>
          <div style={{ marginTop: 6 }}>{err}</div>
          <div style={{ marginTop: 8, opacity: 0.8, fontSize: 13 }}>
            시트 공유가 “링크가 있는 사용자 보기”인지, MonthlyDetail 탭 컬럼명이 month/category/item/type/amount 인지 확인
          </div>
        </div>
      ) : null}

      <section style={{ ...styles.panel, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ fontWeight: 800 }}>월 선택</div>
        <select value={selectedMonth} onChange={(e) => setSelectedMonth(e.target.value)} style={styles.select}>
          {computed.months.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </section>

      <section style={styles.grid}>
        <Kpi title="총자산" value={fmtWon(selected?.totalAsset ?? 0)} hint={selectedMonth} />
        <Kpi title="총부채" value={fmtWon(selected?.totalDebt ?? 0)} hint={selectedMonth} />
        <Kpi title="순자산" value={fmtWon(selected?.net ?? 0)} hint={selectedMonth} />
        <Kpi title="전월 증감액" value={fmtWon(selected?.netChange ?? 0)} hint={prev ? `${prev.month} 대비` : "첫 달"} />
        <Kpi title="전월 증감률" value={selected && prev ? fmtPctRatio(selected.netChangePct) : "-"} hint={prev ? `${prev.month} 대비` : "첫 달"} />
        <Kpi title="부채비율" value={selected ? fmtPctRatio(selected.debtRatio) : "-"} hint="총부채/총자산" />
      </section>

      <section style={styles.panel}>
  <div style={styles.panelHead}>
    <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
      <div style={styles.panelTitle}>순자산 추이</div>

      {/* ✅ 목표 대비 표시 */}
      {selected ? (
        <div
          style={{
            fontSize: 12,
            fontWeight: 800,
            padding: "4px 10px",
            borderRadius: 999,
            border: "1px solid #e5e7eb",
            background: "#fff",
            opacity: 0.95,
          }}
        >
          목표 대비 {((selected.net / GOAL_NET) * 100).toFixed(1)}% · 남은 {fmtWonShort(GOAL_NET - selected.net)}
        </div>
      ) : null}
    </div>

    <div style={styles.panelHint}>월별 누적</div>
  </div>

  <LineChart
    data={computed.summary.map((s) => ({ x: s.month, y: s.net }))}
    height={220}
    goal={GOAL_NET}
  />
</section>

      {/* ✅ 카테고리별 순자산 트리맵 */}
      <section style={styles.panel}>
        <div style={styles.panelHead}>
          <div style={styles.panelTitle}>{selectedMonth} 순자산 구성</div>
          <div style={styles.panelHint}>
            부동산 순자산 = 부동산 자산 − 부동산 부채
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 10 }}>
          <div style={{ fontWeight: 900, fontSize: 14 }}>
            카테고리 순자산 합: {fmtWon(netCategoryTreemap.totalNet)}
          </div>
          <div style={{ opacity: 0.65, fontSize: 12 }}>
            부동산 부채 차감액: {fmtWon(netCategoryTreemap.reDebt)}
          </div>
        </div>

        <SimpleTreemap data={netCategoryTreemap.rows} height={300} />
      </section>

      <section style={styles.twoCol}>
        <div style={styles.panel}>
          <div style={styles.panelHead}>
            <div style={styles.panelTitle}>증가 TOP 5</div>
            <div style={styles.panelHint}>전월 대비</div>
          </div>
          {topUp.length === 0 ? <div style={{ opacity: 0.7 }}>데이터가 더 쌓이면 자동 표시</div> : null}
          <Bars rows={topUp.map((r) => ({ item: r.item, diff: r.diff }))} />
        </div>

        <div style={styles.panel}>
          <div style={styles.panelHead}>
            <div style={styles.panelTitle}>감소 TOP 5</div>
            <div style={styles.panelHint}>전월 대비</div>
          </div>
          {topDown.length === 0 ? <div style={{ opacity: 0.7 }}>데이터가 더 쌓이면 자동 표시</div> : null}
          <Bars rows={topDown.map((r) => ({ item: r.item, diff: Math.abs(r.diff) }))} isDown />
        </div>
      </section>

      <section style={styles.panel}>
        <div style={styles.panelHead}>
          <div style={styles.panelTitle}>항목별 증감 상세</div>
          <div style={styles.panelHint}>선택 월 vs 전월</div>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>항목</th>
                <th style={styles.th}>이번달</th>
                <th style={styles.th}>전월</th>
                <th style={styles.th}>증감</th>
                <th style={styles.th}>증감률</th>
              </tr>
            </thead>
            <tbody>
              {itemChanges.slice(0, 50).map((r) => (
                <tr key={r.item}>
                  <td style={styles.tdStrong}>{r.item}</td>
                  <td style={styles.td}>{fmtWon(r.thisAmount)}</td>
                  <td style={styles.td}>{fmtWon(r.prevAmount)}</td>
                  <td style={styles.td}>{fmtWon(r.diff)}</td>
                  <td style={styles.td}>{r.prevAmount === 0 ? "-" : fmtPctRatio(r.pct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ marginTop: 8, opacity: 0.6, fontSize: 12 }}>증감이 큰 항목 순 상위 50개 표시</div>
        </div>
      </section>
    </main>
  );
}

function Kpi({ title, value, hint }: { title: string; value: string; hint?: string }) {
  return (
    <div style={styles.card}>
      <div style={styles.cardTitle}>{title}</div>
      <div style={styles.cardValue}>{value}</div>
      {hint ? <div style={styles.cardHint}>{hint}</div> : null}
    </div>
  );
}

function Bars({ rows, isDown }: { rows: { item: string; diff: number }[]; isDown?: boolean }) {
  const max = Math.max(1, ...rows.map((r) => r.diff));
  return (
    <div style={{ display: "grid", gap: 10 }}>
      {rows.map((r) => (
        <div key={r.item} style={styles.barRow}>
          <div style={styles.barLabel}>{r.item}</div>
          <div style={styles.barTrack}>
            <div
              style={{
                ...styles.barFill,
                width: `${Math.round((r.diff / max) * 100)}%`,
                background: isDown ? "#2563eb" : "#dc2626",              }}
            />
          </div>
          <div style={styles.barValue}>{fmtWon(isDown ? -r.diff : r.diff)}</div>
        </div>
      ))}
    </div>
  );
}

function LineChart({
  data,
  height,
  goal,
}: {
  data: { x: string; y: number }[];
  height: number;
  goal?: number;
}) {
  const width = 900;
  const pad = 46; // ✅ 왼쪽 라벨 공간 살짝 확보(기존 40 → 46)

  const ys = data.map((d) => d.y);
  const minY0 = Math.min(...ys);
  const maxY0 = Math.max(...ys);

  // ✅ 목표선도 스케일에 포함(안그러면 목표선이 화면 밖으로 날아갈 수 있음)
  const minY = goal != null ? Math.min(minY0, goal) : minY0;
  const maxY = goal != null ? Math.max(maxY0, goal) : maxY0;

  const span = Math.max(1, maxY - minY);

  const yToSvg = (val: number) => pad + ((maxY - val) * (height - pad * 2)) / span;

  // ✅ Y축 눈금 4개(위/중간/중간/아래)
  const TICK_COUNT = 4;
  const ticks = Array.from({ length: TICK_COUNT }, (_, i) => {
    const t = i / (TICK_COUNT - 1); // 0~1
    const v = maxY - span * t;
    return { v, y: yToSvg(v) };
  });

  const points = data.map((d, i) => {
    const x = pad + (i * (width - pad * 2)) / Math.max(1, data.length - 1);
    const y = yToSvg(d.y);
    return { x, y, label: d.x, value: d.y, idx: i };
  });

  const dPath = points.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");

  // ✅ 목표선 y좌표
  const goalY = goal != null ? yToSvg(goal) : null;

  const last = points[points.length - 1];

  return (
    <svg viewBox={`0 0 ${width} ${height}`} style={{ width: "100%", height }}>
      {/* ✅ 가로 그리드 + Y축 라벨 */}
      {ticks.map((t, i) => (
        <g key={i}>
          <line x1={pad} y1={t.y} x2={width - pad} y2={t.y} stroke="#f1f5f9" />
          <text
            x={pad - 10}
            y={t.y + 4}
            textAnchor="end"
            fontSize="12"
            fill="#94a3b8"
            style={{ fontWeight: 800 }}
          >
            {fmtWonShort(t.v)}
          </text>
        </g>
      ))}

      {/* 축(바깥 테두리 느낌 최소만) */}
      <line x1={pad} y1={pad} x2={pad} y2={height - pad} stroke="#e5e7eb" />
      <line x1={pad} y1={height - pad} x2={width - pad} y2={height - pad} stroke="#e5e7eb" />

      {/* ✅ 목표선: 빨간 점선만 + Y축 라벨(목표 10억) */}
      {goalY != null ? (
        <g>
          <line
            x1={pad}
            y1={goalY}
            x2={width - pad}
            y2={goalY}
            stroke="#dc2626"
            strokeDasharray="6 6"
            strokeWidth={2}
            opacity={0.9}
          />
          <text
            x={pad - 10}
            y={goalY + 4}
            textAnchor="end"
            fontSize="12"
            fill="#dc2626"
            style={{ fontWeight: 900 }}
          >
            목표 {goal != null ? fmtWonShort(goal) : ""}
          </text>
        </g>
      ) : null}

      {/* 라인 */}
      <path d={dPath} fill="none" stroke="#111" strokeWidth={3} />

      {/* ✅ 점: 마지막 점만 크게 + 말풍선 고정, 나머지는 작은 점만 */}
      {points.map((p) => {
        const isLast = p.idx === points.length - 1;

        if (!isLast) {
          return <circle key={p.label} cx={p.x} cy={p.y} r={3} fill="#111" opacity={0.9} />;
        }

        return (
          <g key={p.label}>
            <circle cx={p.x} cy={p.y} r={5} fill="#111" />
            <rect x={p.x - 92} y={p.y - 42} width={184} height={30} rx={10} fill="white" stroke="#e5e7eb" />
            <text x={p.x} y={p.y - 22} textAnchor="middle" fontSize="12" fill="#111" style={{ fontWeight: 800 }}>
              {p.label} · {fmtWon(p.value)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/**
 * ✅ 간단 트리맵(가로 비율형)
 * - 여기서는 “카테고리별 순자산”만 보여주기 때문에 이 형태가 가장 직관적임
 * - 작은 박스는 라벨 숨김으로 겹침 방지
 */
 function SimpleTreemap({
  data,
  height,
}: {
  data: { name: string; value: number }[];
  height: number;
}) {
  const total = data.reduce((a, b) => a + b.value, 0) || 1;

  // 🔥 최소 폭 보장 (전체의 최소 6%)
  const MIN_PCT = 6;

  // 1️⃣ 실제 퍼센트 계산
  let adjusted = data.map((d) => ({
    ...d,
    rawPct: (d.value / total) * 100,
  }));

  // 2️⃣ 최소폭보다 작은 항목 강제 보정
  adjusted = adjusted.map((d) => ({
    ...d,
    finalPct: d.rawPct < MIN_PCT ? MIN_PCT : d.rawPct,
  }));

  // 3️⃣ 합이 100% 넘으면 재조정
  const sumPct = adjusted.reduce((a, b) => a + b.finalPct, 0);

  if (sumPct !== 100) {
    adjusted = adjusted.map((d) => ({
      ...d,
      finalPct: (d.finalPct / sumPct) * 100,
    }));
  }

  return (
    <div
      style={{
        display: "flex",
        height,
        borderRadius: 18,
        overflow: "hidden",
        border: "1px solid #eee",
        background: "#fff",
      }}
    >
      {adjusted.map((d, idx) => {
        const pctText = `${d.rawPct.toFixed(0)}%`;
        const valText = fmtWonShort(d.value);

        const bg = `rgba(17,17,17,${0.18 + (idx % 6) * 0.07})`;

        return (
          <div
            key={d.name}
            style={{
              width: `${d.finalPct}%`,
              background: bg,
              borderRight: "2px solid #fff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 10,
              minWidth: 90, // 🔥 최소 픽셀 폭 보장
            }}
            title={`${d.name}\n${fmtWon(d.value)}\n${d.rawPct.toFixed(1)}%`}
          >
            <div
              style={{
                textAlign: "center",
                color: "#111",
                fontWeight: 900,
                lineHeight: 1.2,
              }}
            >
              <div style={{ fontSize: 18 }}>{d.name}</div>
              <div style={{ fontSize: 16, marginTop: 6 }}>{pctText}</div>
              <div style={{ fontSize: 14, marginTop: 4 }}>{valText}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    padding: 26,
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial",
    background: "#fafafa",
    minHeight: "100vh",
  },
  header: {
    display: "flex",
    alignItems: "flex-end",
    justifyContent: "space-between",
    marginBottom: 14,
  },
  title: { fontSize: 26, fontWeight: 900, letterSpacing: -0.3 },
  sub: { marginTop: 6, opacity: 0.65 },
  badge: {
    fontSize: 12,
    padding: "6px 10px",
    borderRadius: 999,
    border: "1px solid #e9e9e9",
    background: "white",
    opacity: 0.9,
  },
  errorBox: {
    padding: 14,
    border: "1px solid #f99",
    borderRadius: 12,
    background: "#fff5f5",
    marginTop: 12,
  },
  panel: {
    border: "1px solid #eee",
    borderRadius: 18,
    padding: 16,
    background: "white",
    boxShadow: "0 1px 10px rgba(0,0,0,0.04)",
    marginTop: 14,
  },
  panelHead: { display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 12 },
  panelTitle: { fontSize: 16, fontWeight: 800 },
  panelHint: { fontSize: 12, opacity: 0.6 },
  select: {
    padding: "10px 12px",
    borderRadius: 12,
    border: "1px solid #e5e7eb",
    background: "white",
    fontWeight: 700,
  },
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
    gap: 12,
    marginTop: 12,
  },
  card: {
    border: "1px solid #eee",
    borderRadius: 18,
    padding: 14,
    background: "white",
    boxShadow: "0 1px 10px rgba(0,0,0,0.04)",
  },
  cardTitle: { fontSize: 13, opacity: 0.7 },
  cardValue: { fontSize: 24, fontWeight: 900, marginTop: 8 },
  cardHint: { fontSize: 12, opacity: 0.55, marginTop: 8 },
  twoCol: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
    gap: 12,
    marginTop: 14,
  },
  barRow: { display: "grid", gridTemplateColumns: "140px 1fr 120px", gap: 10, alignItems: "center" },
  barLabel: { fontWeight: 800, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  barTrack: { height: 10, borderRadius: 999, background: "#f0f0f0", overflow: "hidden" },
  barFill: { height: "100%", borderRadius: 999, background: "#111" },
  barValue: { textAlign: "right", fontVariantNumeric: "tabular-nums" },
  table: { width: "100%", borderCollapse: "collapse" },
  th: { textAlign: "left", padding: "10px 8px", borderBottom: "1px solid #f2f2f2", opacity: 0.7, fontSize: 13 },
  td: { padding: "10px 8px", borderBottom: "1px solid #f6f6f6", fontSize: 13 },
  tdStrong: { padding: "10px 8px", borderBottom: "1px solid #f6f6f6", fontSize: 13, fontWeight: 800 },
};