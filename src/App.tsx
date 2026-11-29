import { useMemo, useState } from 'react';

/* ---------------- data ---------------- */

interface Bench {
  label: string;
  score: number;
}

interface ModelSpec {
  id: string;
  name: string;
  arch: string;
  status: 'GA' | 'Beta';
  baseTps: number;
  baseTtft: number;
  cacheAffinity: number;
  arRef: { name: string; tps: number; ttft: number };
  benches: Bench[];
}

interface PolicySpec {
  id: string;
  name: string;
  source: string;
  speed: number;
  quality: number;
  hitRate: number;
  blurb: string;
  mechanism: string;
}

const MODELS: ModelSpec[] = [
  {
    id: 'llada2-100b-flash',
    name: 'LLaDA2.0-100B-flash',
    arch: 'MoE · 100B total · ~3B active',
    status: 'GA',
    baseTps: 240,
    baseTtft: 6.4,
    cacheAffinity: 1.0,
    arRef: { name: 'Qwen3-30B-A3B-Instruct', tps: 1540, ttft: 0.42 },
    benches: [
      { label: 'GSM8K', score: 86.4 },
      { label: 'HumanEval', score: 94.51 },
      { label: 'MBPP', score: 88.29 },
      { label: 'BFCL v3', score: 75.43 },
      { label: 'AIME', score: 60.0 },
      { label: 'IFEval', score: 81.9 },
    ],
  },
  {
    id: 'llada2-16b-mini',
    name: 'LLaDA2.0-16B-mini',
    arch: 'Dense · 16B',
    status: 'GA',
    baseTps: 380,
    baseTtft: 3.4,
    cacheAffinity: 1.05,
    arRef: { name: 'Qwen2.5-14B-Instruct', tps: 2300, ttft: 0.31 },
    benches: [
      { label: 'GSM8K', score: 79.8 },
      { label: 'HumanEval', score: 74.2 },
      { label: 'MBPP', score: 66.5 },
      { label: 'BFCL v3', score: 58.7 },
      { label: 'AIME', score: 23.3 },
      { label: 'IFEval', score: 74.6 },
    ],
  },
  {
    id: 'dream-7b',
    name: 'Dream 7B',
    arch: 'Dense · 7B',
    status: 'Beta',
    baseTps: 420,
    baseTtft: 2.8,
    cacheAffinity: 1.1,
    arRef: { name: 'Qwen2.5-7B-Instruct', tps: 2900, ttft: 0.28 },
    benches: [
      { label: 'GSM8K', score: 70.4 },
      { label: 'HumanEval', score: 62.0 },
      { label: 'MBPP', score: 54.8 },
      { label: 'BFCL v3', score: 44.2 },
      { label: 'AIME', score: 13.3 },
      { label: 'IFEval', score: 68.9 },
    ],
  },
  {
    id: 'llada-1.5-8b',
    name: 'LLaDA 1.5 8B',
    arch: 'Dense · 8B',
    status: 'GA',
    baseTps: 400,
    baseTtft: 3.0,
    cacheAffinity: 1.08,
    arRef: { name: 'LLaMA3.1-8B-Instruct', tps: 2750, ttft: 0.29 },
    benches: [
      { label: 'GSM8K', score: 74.6 },
      { label: 'HumanEval', score: 65.3 },
      { label: 'MBPP', score: 57.1 },
      { label: 'BFCL v3', score: 46.8 },
      { label: 'AIME', score: 16.7 },
      { label: 'IFEval', score: 71.2 },
    ],
  },
];

const POLICIES: PolicySpec[] = [
  {
    id: 'fastdllm',
    name: 'Block-wise KV',
    source: 'Fast-dLLM',
    speed: 4.6,
    quality: -0.4,
    hitRate: 0.71,
    blurb: 'The original block-wise approximate cache, with paged reuse and standard memory management.',
    mechanism: 'block-wise refresh per denoising step · rest reused',
  },
  {
    id: 'freecache',
    name: 'FreeCache',
    source: 'FlashDLM',
    speed: 4.1,
    quality: -0.15,
    hitRate: 0.78,
    blurb: 'Reuses stable KV projections across denoising steps; strong on long prompts.',
    mechanism: 'projection-stability test gates reuse vs recompute',
  },
  {
    id: 'd2cache',
    name: 'd²Cache',
    source: 'two-stage fine-grained select',
    speed: 3.9,
    quality: 0.35,
    hitRate: 0.83,
    blurb: 'Refreshes only the KV states that actually change per step — reports quality gains alongside speedups on LLaDA and Dream.',
    mechanism: 'stage 1 selects changed states · stage 2 fine refresh',
  },
];

const STEP_OPTIONS = [8, 16, 24, 32, 48];

const NAV: Array<[string, string]> = [
  ['dial', 'Dial'],
  ['policies', 'Policies'],
  ['catalog', 'Catalog'],
  ['turbo', 'Turbo'],
  ['limits', 'Limits'],
];

const TURBO_ROWS: Array<{ name: string; note: string; steps: number; certified: boolean; hot: boolean }> = [
  { name: 'Default serving', note: '32-step baseline', steps: 32, certified: true, hot: false },
  { name: 'Half steps · raw checkpoint', note: 'unbounded drop', steps: 16, certified: false, hot: false },
  { name: 'Half steps · turbo certified', note: 'bounded, measured drop', steps: 16, certified: true, hot: true },
];

const OPEN_QS: Array<[string, string]> = [
  ['Long-context drift', 'Cumulative accuracy drift of approximate caching over long contexts is unmeasured in-engine.'],
  ['Threshold generalization', 'Per-domain calibration of the dial is manual; raw confidence is overconfident near sequence end, so the quasi-LR bias is on by default.'],
  ['Small-batch overhead', 'Block-wise cache management may negate throughput gains at small batch sizes in paged-attention systems.'],
  ['TTFT', 'Iterative denoising is multi-pass; AR-parity time-to-first-token is not established.'],
  ['Certification cost', 'The step-budget pass is evidenced only on a 7B code model; cost and stability at larger scales are unvalidated.'],
];

/* ---------------- simulation ---------------- */

interface Sim {
  tps: number;
  ttft: number;
  qualityDelta: number;
  stepQuality: number;
  dialQuality: number;
  policyQuality: number;
  confidenceFloor: number;
  tokensPerStep: number;
  hitRate: number;
  vsVanilla: number;
  arRatio: number;
  arTps: number;
  arTtft: number;
}

function simulate(m: ModelSpec, p: PolicySpec, dial: number, steps: number, certified: boolean): Sim {
  const t = dial / 100;
  const parallelMult = 0.92 + Math.pow(t, 1.1) * 2.35;
  const stepMult = Math.pow(32 / steps, 0.85);
  const cacheMult = p.speed * m.cacheAffinity;
  const tps = m.baseTps * cacheMult * parallelMult * stepMult;
  const ttft = Math.max(0.3, (m.baseTtft * (steps / 32)) / Math.pow(cacheMult, 0.45));
  const dialQuality = -Math.pow(t, 1.3) * 2.6;
  const deficit = steps < 32 ? 32 / steps - 1 : 0;
  const stepQuality =
    deficit > 0
      ? certified
        ? -deficit * 1.15
        : -deficit * 5.6
      : Math.min(1.2, (steps - 32) * 0.06);
  return {
    tps: tps,
    ttft: ttft,
    qualityDelta: p.quality + dialQuality + stepQuality,
    stepQuality: stepQuality,
    dialQuality: dialQuality,
    policyQuality: p.quality,
    confidenceFloor: 0.95 - dial * 0.0042,
    tokensPerStep: 1 + t * 23,
    hitRate: Math.max(0.4, p.hitRate - t * 0.09),
    vsVanilla: cacheMult * parallelMult * stepMult,
    arRatio: tps / m.arRef.tps,
    arTps: m.arRef.tps,
    arTtft: m.arRef.ttft,
  };
}

/* ---------------- helpers ---------------- */

const fmtInt = (v: number) => Math.round(v).toLocaleString('en-US');
const signed = (v: number) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(1);
const fmtK = (v: number) => {
  if (v >= 1000) {
    const k = v / 1000;
    const s = k >= 10 ? String(Math.round(k)) : k.toFixed(1);
    return s + 'k';
  }
  return String(Math.round(v));
};

function buildConfig(m: ModelSpec, p: PolicySpec, s: Sim, steps: number, certified: boolean): string {
  const lines: string[] = [
    '{',
    '  "model": "' + m.id + '",',
    '  "cache_policy": "' + p.id + '",',
    '  "decode": {',
    '    "mode": "adaptive_parallel",',
    '    "confidence_floor": ' + s.confidenceFloor.toFixed(2) + ',',
    '    "quasi_lr_bias": true',
    '  },',
    '  "step_budget": ' + steps + (steps < 32 && certified ? ',' : ''),
  ];
  if (steps < 32 && certified) lines.push('  "certified_profile": "turbo-v1"');
  lines.push('}');
  return lines.join('\n');
}

/* ---------------- icons ---------------- */

const I = {
  arrow: (
    <svg width='15' height='15' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path d='M2.5 8h10.5M9 3.8 13.2 8 9 12.2' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round' />
    </svg>
  ),
  check: (
    <svg width='13' height='13' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path d='M3 8.6l3.1 3.1L13 4.8' stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round' />
    </svg>
  ),
  copy: (
    <svg width='13' height='13' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <rect x='5.6' y='5.6' width='8' height='8' rx='1.6' stroke='currentColor' strokeWidth='1.5' />
      <path d='M10.4 3.4V3a1.4 1.4 0 0 0-1.4-1.4H3.4A1.4 1.4 0 0 0 2 3v5.6a1.4 1.4 0 0 0 1.4 1.4h.4' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' />
    </svg>
  ),
  warn: (
    <svg width='17' height='17' viewBox='0 0 20 20' fill='none' aria-hidden='true'>
      <path d='M10 2.6 18.4 17H1.6L10 2.6Z' stroke='currentColor' strokeWidth='1.7' strokeLinejoin='round' />
      <path d='M10 8v4.2' stroke='currentColor' strokeWidth='1.7' strokeLinecap='round' />
      <circle cx='10' cy='15.1' r='1.05' fill='currentColor' />
    </svg>
  ),
  down: (
    <svg width='16' height='10' viewBox='0 0 16 10' fill='none' aria-hidden='true'>
      <path d='M2 2l6 6 6-6' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round' />
    </svg>
  ),
};

/* ---------------- styles ---------------- */

const CSS = `
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:#0B1120;color:#E9EFFA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;font-size:15.5px;line-height:1.55;-webkit-font-smoothing:antialiased}
button{font-family:inherit}
.wrap{max-width:1120px;margin:0 auto;padding:0 20px}
.card{background:#121B31;border:1px solid #243149;border-radius:16px}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace}
.btn{display:inline-flex;align-items:center;gap:8px;border:none;cursor:pointer;font-weight:600;border-radius:10px;font-size:15px;padding:11px 18px;transition:background .15s,border-color .15s,color .15s}
.btn-primary{background:#5EEAD4;color:#062A22}
.btn-primary:hover{background:#7FF0DE}
.btn-ghost{background:transparent;color:#E9EFFA;border:1px solid #3A4A6B}
.btn-ghost:hover{border-color:#5EEAD4;color:#8FE7D8}
.chip{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;padding:3px 10px;border-radius:999px;border:1px solid #2C3A57;color:#C6D4EC;background:#0E1628}
.chip.good{border-color:#2C6E62;color:#8FE7D8}
.chip.warn{border-color:#7A5A14;color:#FCD34D}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.kicker{font-size:12.5px;letter-spacing:.14em;text-transform:uppercase;color:#5EEAD4;font-weight:700}
h2{font-size:clamp(24px,3.4vw,31px);line-height:1.22;margin:10px 0 12px}
.lede{color:#B9C8E4;max-width:780px;margin:0}
.sec{padding-top:64px}
.hdr{position:sticky;top:0;z-index:60;background:rgba(11,17,32,.9);backdrop-filter:blur(10px);border-bottom:1px solid #1D2942}
.hdr-in{display:flex;align-items:center;gap:16px;padding:10px 20px}
.brand{display:flex;align-items:center;gap:10px;min-width:0}
.brand-name{font-weight:800;font-size:17px;line-height:1.2}
.brand-tag{font-size:11.5px;color:#AFC2DF;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nav-links{display:flex;gap:2px;margin-left:auto}
.nav-links button{background:none;border:none;color:#C6D4EC;font-size:14px;padding:7px 10px;border-radius:8px;cursor:pointer}
.nav-links button:hover{color:#8FE7D8;background:#16203A}
.hdr-cta{padding:8px 14px;font-size:14px;flex:none}
.hero{padding:58px 0 8px;background:radial-gradient(1100px 480px at 12% -10%,rgba(94,234,212,.10),transparent 60%),radial-gradient(900px 420px at 95% 0%,rgba(165,180,252,.08),transparent 55%)}
.hero-grid{display:grid;grid-template-columns:1.12fr .88fr;gap:36px;align-items:center}
.badge{display:inline-flex;align-items:center;gap:8px;font-size:12.5px;font-weight:600;color:#8FE7D8;border:1px solid #245F55;background:rgba(94,234,212,.07);padding:5px 12px;border-radius:999px;margin-bottom:18px}
h1{font-size:clamp(29px,4.6vw,45px);line-height:1.13;margin:0 0 16px;letter-spacing:-.01em}
.cta-row{display:flex;flex-wrap:wrap;gap:12px;margin:22px 0 26px}
.stats{display:flex;flex-wrap:wrap;gap:22px;border-top:1px solid #1D2942;padding-top:18px}
.stat{flex:1 1 150px;min-width:140px}
.stat-v{font-size:26px;font-weight:700;color:#5EEAD4}
.stat-l{font-size:12.5px;color:#AFC2DF;line-height:1.45;margin-top:2px}
.flow{padding:18px;display:flex;flex-direction:column;gap:5px}
.flow-step{background:#0E1628;border:1px solid #22304E;border-radius:12px;padding:11px 14px}
.flow-step.hot{border-color:#2C6E62;background:rgba(94,234,212,.05)}
.flow-k{font-size:11.5px;letter-spacing:.1em;text-transform:uppercase;color:#5EEAD4;font-weight:700;margin-bottom:3px}
.flow-t{font-size:13.5px;color:#C3D2EA}
.flow-arrow{display:flex;justify-content:center;color:#5E739A}
.tok-row{display:flex;gap:5px;flex-wrap:wrap;margin:7px 0 4px}
.tok{width:17px;height:17px;border-radius:4px}
.tok.on{background:#5EEAD4;opacity:.9}
.tok.off{border:1.5px dashed #4A5E82}
.config-grid{display:grid;grid-template-columns:350px minmax(0,1fr);gap:20px;margin-top:28px;align-items:start}
.ctl{padding:20px;display:flex;flex-direction:column;gap:20px}
.ctl-label{font-size:12.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#8FA3C4;display:block;margin-bottom:8px}
.model-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.m-btn{display:flex;flex-direction:column;gap:2px;text-align:left;background:#0E1628;border:1px solid #22304E;border-radius:10px;padding:9px 11px;cursor:pointer;color:#E9EFFA}
.m-btn.on{border-color:#5EEAD4;background:rgba(94,234,212,.07)}
.m-name{font-size:13px;font-weight:700}
.m-arch{font-size:11.5px;color:#AFC2DF}
.pol{display:block;width:100%;text-align:left;background:#0E1628;border:1px solid #22304E;border-radius:10px;padding:9px 11px;cursor:pointer;color:#E9EFFA}
.pol.on{border-color:#5EEAD4;background:rgba(94,234,212,.07)}
.pol-name{font-size:13.5px;font-weight:700}
.pol-src{font-size:11.5px;color:#AFC2DF;font-weight:500;margin-left:6px}
.pol-blurb{font-size:12.5px;color:#B9C8E4;margin:3px 0 0;line-height:1.45}
.seg{display:flex;flex-wrap:wrap;gap:8px}
.seg button{flex:1 1 44px;background:#0E1628;border:1px solid #22304E;color:#CBD8EE;border-radius:9px;padding:8px 4px;font-size:14px;cursor:pointer;font-weight:600}
.seg button.on{border-color:#5EEAD4;color:#8FE7D8;background:rgba(94,234,212,.07)}
.dial-ends{display:flex;justify-content:space-between;font-size:11.5px;color:#AFC2DF;margin-top:2px}
.dial-read{display:flex;gap:16px;flex-wrap:wrap;font-size:13px;color:#C6D4EC;margin-top:8px}
.dial-read b{color:#8FE7D8}
.switch-row{display:flex;align-items:flex-start;gap:10px;font-size:14px;cursor:pointer;color:#E9EFFA}
.switch-row input{accent-color:#5EEAD4;width:17px;height:17px;margin-top:2px;flex:none}
.warn-inline{display:flex;gap:8px;align-items:flex-start;font-size:12.5px;color:#FCD34D;background:rgba(251,191,36,.08);border:1px solid #7A5A14;border-radius:10px;padding:8px 11px}
.warn-inline svg{flex:none;margin-top:1px}
.res{display:flex;flex-direction:column;gap:16px;min-width:0}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(185px,1fr));gap:14px}
.tile{background:#121B31;border:1px solid #243149;border-radius:14px;padding:15px 17px}
.tile-k{font-size:11.5px;letter-spacing:.08em;text-transform:uppercase;color:#8FA3C4;font-weight:700}
.tile-v{font-size:29px;font-weight:700;margin:6px 0 3px}
.tile-v .unit{font-size:13.5px;color:#AFC2DF;font-weight:600;margin-left:3px}
.tile-sub{font-size:12.5px;color:#AFC2DF;margin-bottom:9px;line-height:1.45}
.res-card{background:#121B31;border:1px solid #243149;border-radius:14px;padding:17px 18px}
.res-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.res-title{font-size:15px;font-weight:700}
.res-note{font-size:12.5px;color:#AFC2DF}
.two-col{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}
pre.cfg{margin:0;background:#0A1222;border:1px solid #22304E;border-radius:10px;padding:14px;font-size:12.5px;line-height:1.65;overflow:auto;color:#CFE3DC}
.copy-btn{display:inline-flex;align-items:center;gap:6px;background:#0E1628;border:1px solid #22304E;color:#CBD8EE;border-radius:8px;padding:5px 11px;font-size:12.5px;cursor:pointer}
.copy-btn:hover{border-color:#5EEAD4;color:#8FE7D8}
.legend{display:flex;gap:16px;flex-wrap:wrap;font-size:12px;color:#AFC2DF;margin-top:10px}
.lg{display:inline-flex;align-items:center;gap:6px}
.lg i{display:inline-block;width:14px;height:3px;border-radius:2px}
.pol-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:18px;margin-top:28px}
.pol-card{display:flex;flex-direction:column;gap:12px;padding:18px}
.pol-card.on{border-color:#2C6E62;box-shadow:inset 0 0 0 1px #2C6E62}
.cat-list{display:flex;flex-direction:column;gap:12px;margin-top:28px}
.cat-row{display:flex;flex-wrap:wrap;align-items:center;gap:12px 18px;background:#121B31;border:1px solid #243149;border-radius:14px;padding:15px 18px}
.cat-row.on{border-color:#2C6E62;box-shadow:inset 0 0 0 1px #2C6E62}
.cat-benches{display:flex;gap:6px;flex-wrap:wrap}
.cat-tps{font-size:13.5px;color:#CBD8EE}
.cat-btn{margin-left:auto;padding:8px 14px;font-size:13.5px}
.turbo-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px;margin-top:28px;align-items:start}
.turbo-table{display:flex;flex-direction:column;gap:9px}
.trow{display:grid;grid-template-columns:1.6fr .55fr .95fr .8fr;gap:8px;align-items:center;padding:11px 14px;border:1px solid #22304E;border-radius:12px;background:#0E1628;font-size:13.5px}
.trow.head{color:#8FA3C4;font-size:11px;text-transform:uppercase;letter-spacing:.07em;background:none;border:none;padding:0 14px}
.trow.hot{border-color:#2C6E62;background:rgba(94,234,212,.06)}
.t-name{font-weight:600}
.t-name em{display:block;font-style:normal;font-weight:400;font-size:11.5px;color:#AFC2DF;margin-top:1px}
.tick-list{list-style:none;padding:0;margin:0;display:grid;gap:11px;font-size:14.5px;color:#C3D2EA}
.tick-list li{display:flex;gap:9px;align-items:flex-start}
.tick-list svg{color:#5EEAD4;flex:none;margin-top:3px}
.callout{display:flex;gap:12px;border:1px solid #7A5A14;background:rgba(251,191,36,.07);border-radius:14px;padding:15px 17px;margin-top:18px;color:#F3D9A0;font-size:13.5px;line-height:1.55}
.callout svg{flex:none;margin-top:2px;color:#FBBF24}
.callout b{color:#FCD34D}
.limits-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:18px;margin-top:28px}
.oq{display:flex;gap:10px;padding:11px 0;border-top:1px solid #1D2942;font-size:14px;color:#C3D2EA;line-height:1.5}
.oq b{color:#E9EFFA}
.oq-k{color:#8FE7D8;font-weight:700;flex:none;width:16px}
.pilot-card{padding:46px 30px;text-align:center;margin-top:66px}
.pilot-card h2{margin:8px 0 10px}
.pilot-card p{color:#B9C8E4;max-width:640px;margin:0 auto 22px;font-size:15.5px}
.fine{font-size:12px;color:#8FA3C4;max-width:780px;margin:20px auto 0;line-height:1.55}
.foot{border-top:1px solid #1D2942;margin-top:66px;padding:22px 0 30px}
.foot-in{display:flex;flex-wrap:wrap;gap:8px 20px;justify-content:space-between;font-size:12.5px;color:#8FA3C4}
@media(max-width:960px){.config-grid{grid-template-columns:1fr}.hero-grid{grid-template-columns:1fr}.hero-flow{max-width:600px}}
@media(max-width:880px){.two-col{grid-template-columns:1fr}.turbo-grid{grid-template-columns:1fr}}
@media(max-width:820px){.nav-links{display:none}}
@media(max-width:600px){.trow{grid-template-columns:1fr 1fr}.trow.head{display:none}.trow .t-name{grid-column:1/-1}}
@media(max-width:430px){.hdr-cta{display:none}.hdr-in{padding:10px 16px}.wrap{padding:0 16px}}
`;

/* ---------------- shared components ---------------- */

function Logo() {
  return (
    <svg width='30' height='30' viewBox='0 0 32 32' aria-hidden='true' style={{ flex: 'none' }}>
      <rect x='1.5' y='1.5' width='29' height='29' rx='8.5' fill='none' stroke='#5EEAD4' strokeWidth='2' />
      <rect x='7' y='8.6' width='11' height='3.6' rx='1.8' fill='#5EEAD4' />
      <rect x='7' y='14.2' width='18' height='3.6' rx='1.8' fill='#A5B4FC' />
      <rect x='7' y='19.8' width='14' height='3.6' rx='1.8' fill='#5EEAD4' opacity='0.55' />
    </svg>
  );
}

function TradeoffChart(props: { model: ModelSpec; policy: PolicySpec; steps: number; certified: boolean; sim: Sim }) {
  const { model, policy, steps, certified, sim } = props;
  const W = 560;
  const H = 250;
  const pad = { l: 46, r: 16, t: 16, b: 34 };
  const yMin = -9;
  const yMax = 2;
  const xMax = Math.max(sim.arTps * 1.45, sim.tps * 1.18, 500);
  const xs = (v: number) => pad.l + (v / xMax) * (W - pad.l - pad.r);
  const ys = (v: number) => {
    const c = Math.max(yMin, Math.min(yMax, v));
    return pad.t + (1 - (c - yMin) / (yMax - yMin)) * (H - pad.t - pad.b);
  };
  const pts: string[] = [];
  for (let d = 0; d <= 100; d += 4) {
    const s = simulate(model, policy, d, steps, certified);
    pts.push(xs(s.tps).toFixed(1) + ',' + ys(s.qualityDelta).toFixed(1));
  }
  const arX = xs(sim.arTps);
  const yTicks = [2, 0, -3, -6, -9];
  const xTicks = [0, sim.arTps, xMax];
  const yLabel = (t: number) => (t === 0 ? '0' : t > 0 ? '+' + t : '−' + Math.abs(t));
  return (
    <svg
      viewBox={'0 0 ' + W + ' ' + H}
      style={{ width: '100%', height: 'auto', display: 'block' }}
      role='img'
      aria-label='Quality delta versus throughput for the current endpoint configuration'
    >
      <rect x={arX} y={pad.t} width={Math.max(0, W - pad.r - arX)} height={H - pad.t - pad.b} fill='#5EEAD4' opacity='0.06' />
      {yTicks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={W - pad.r} y1={ys(t)} y2={ys(t)} stroke='#22304E' strokeWidth='1' />
          <text x={pad.l - 7} y={ys(t) + 3.5} textAnchor='end' fontSize='11' fill='#8FA3C4'>
            {yLabel(t)}
          </text>
        </g>
      ))}
      <line x1={pad.l} x2={W - pad.r} y1={H - pad.b} y2={H - pad.b} stroke='#2A3A5C' strokeWidth='1' />
      {xTicks.map((v) => (
        <text key={v} x={xs(v)} y={H - pad.b + 15} textAnchor='middle' fontSize='11' fill='#8FA3C4'>
          {fmtK(v)}
        </text>
      ))}
      <text x={W - pad.r} y={H - 4} textAnchor='end' fontSize='10.5' fill='#6E82A6'>
        throughput · tok/s (batch 16)
      </text>
      <text x={4} y={12} fontSize='10.5' fill='#6E82A6'>
        quality Δ (pts)
      </text>
      <line x1={arX} x2={arX} y1={pad.t} y2={H - pad.b} stroke='#A5B4FC' strokeWidth='1.5' strokeDasharray='5 4' />
      <text x={arX - 6} y={pad.t + 11} textAnchor='end' fontSize='11' fill='#A5B4FC'>
        AR ref
      </text>
      <text x={W - pad.r - 4} y={pad.t + 11} textAnchor='end' fontSize='10.5' fill='#5EEAD4' opacity='0.85'>
        ≥ AR parity
      </text>
      <polyline points={pts.join(' ')} fill='none' stroke='#8FE7D8' strokeWidth='2.5' strokeLinecap='round' strokeLinejoin='round' />
      <circle cx={xs(sim.tps)} cy={ys(sim.qualityDelta)} r='9' fill='#5EEAD4' opacity='0.22' />
      <circle cx={xs(sim.tps)} cy={ys(sim.qualityDelta)} r='4.5' fill='#5EEAD4' stroke='#0B1120' strokeWidth='1.5' />
    </svg>
  );
}

function BenchBars(props: { model: ModelSpec; delta: number }) {
  const { model, delta } = props;
  return (
    <div style={{ display: 'grid', gap: 11 }}>
      {model.benches.map((b) => {
        const adj = Math.max(0, Math.min(100, b.score + delta));
        return (
          <div
            key={b.label}
            style={{ display: 'grid', gridTemplateColumns: '82px minmax(0,1fr) 116px', alignItems: 'center', gap: 10 }}
          >
            <span style={{ fontSize: 13, color: '#AFC2DF' }}>{b.label}</span>
            <div
              style={{
                position: 'relative',
                height: 10,
                borderRadius: 5,
                background: '#0D1526',
                border: '1px solid #22304E',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: 0,
                  width: adj + '%',
                  background: delta >= 0 ? 'linear-gradient(90deg,#2DD4BF,#5EEAD4)' : 'linear-gradient(90deg,#D97706,#FBBF24)',
                }}
              />
              <div
                style={{
                  position: 'absolute',
                  top: -2,
                  bottom: -2,
                  left: 'calc(' + b.score + '% - 1px)',
                  width: 2,
                  background: '#E9EFFA',
                  opacity: 0.9,
                }}
              />
            </div>
            <span className='mono' style={{ fontSize: 12.5, color: '#CBD8EE', whiteSpace: 'nowrap' }}>
              {b.score.toFixed(1)} → {adj.toFixed(1)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/* ---------------- app ---------------- */

export default function App() {
  const [modelId, setModelId] = useState(MODELS[0].id);
  const [policyId, setPolicyId] = useState('d2cache');
  const [dial, setDial] = useState(55);
  const [steps, setSteps] = useState(32);
  const [certified, setCertified] = useState(true);
  const [copied, setCopied] = useState(false);
  const [piloted, setPiloted] = useState(false);

  const model = MODELS.find((m) => m.id === modelId) ?? MODELS[0];
  const policy = POLICIES.find((p) => p.id === policyId) ?? POLICIES[0];
  const sim = useMemo(
    () => simulate(model, policy, dial, steps, certified),
    [model, policy, dial, steps, certified]
  );
  const cfg = useMemo(
    () => buildConfig(model, policy, sim, steps, certified),
    [model, policy, sim, steps, certified]
  );

  const go = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const copyCfg = async () => {
    try {
      await navigator.clipboard.writeText(cfg);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard unavailable in this context */
    }
  };

  const committed = Math.min(12, 3 + Math.round((dial / 100) * 9));

  return (
    <div>
      <style>{CSS}</style>

      <header className='hdr'>
        <div className='wrap hdr-in' style={{ padding: 0 }}>
          <div className='brand'>
            <Logo />
            <div style={{ minWidth: 0 }}>
              <div className='brand-name'>DiffServe</div>
              <div className='brand-tag'>Training-free fast serving for diffusion LLMs</div>
            </div>
          </div>
          <nav className='nav-links' aria-label='Sections'>
            {NAV.map(([id, label]) => (
              <button key={id} type='button' onClick={() => go(id)}>
                {label}
              </button>
            ))}
          </nav>
          <button type='button' className='btn btn-primary hdr-cta' onClick={() => go('pilot')}>
            Book a pilot
          </button>
        </div>
      </header>

      <main>
        <section className='hero' id='top'>
          <div className='wrap hero-grid'>
            <div>
              <span className='badge'>Now in catalog · LLaDA2.0 16B & 100B-flash MoE · Dream</span>
              <h1>Serve diffusion LLMs at AR-competitive latency — with zero retraining.</h1>
              <p className='lede' style={{ fontSize: 17 }}>
                DiffServe packages approximate KV caching and confidence-aware parallel decoding as
                engine features, so LLaDA2.0 and Dream endpoints ship with a per-endpoint
                accuracy-vs-latency dial.
              </p>
              <div className='cta-row'>
                <button
                  type='button'
                  className='btn btn-primary'
                  data-cta='configure-endpoint'
                  onClick={() => go('dial')}
                >
                  Configure an endpoint {I.arrow}
                </button>
                <button type='button' className='btn btn-ghost' onClick={() => go('catalog')}>
                  Browse the model catalog
                </button>
              </div>
              <div className='stats'>
                <div className='stat'>
                  <div className='stat-v mono'>27.6×</div>
                  <div className='stat-l'>max throughput vs vanilla dLLM — published, training-free</div>
                </div>
                <div className='stat'>
                  <div className='stat-v mono'>0</div>
                  <div className='stat-l'>retraining steps for the core stack</div>
                </div>
                <div className='stat'>
                  <div className='stat-v mono'>3</div>
                  <div className='stat-l'>independently validated cache policies, per endpoint</div>
                </div>
              </div>
            </div>
            <div className='hero-flow'>
              <div className='card flow'>
                <div className='flow-step'>
                  <div className='flow-k'>1 · Prompt</div>
                  <div className='flow-t'>
                    Bidirectional context — every token attends to every token, so naive KV reuse breaks
                    token dependencies.
                  </div>
                </div>
                <div className='flow-arrow'>{I.down}</div>
                <div className='flow-step hot'>
                  <div className='flow-k'>2 · Approximate KV cache</div>
                  <div className='flow-t'>
                    {policy.name} — refresh only what changes across {steps} denoising steps; the rest is
                    paged and reused with standard memory management.
                  </div>
                  <div className='chips' style={{ marginTop: 8 }}>
                    <span className='chip'>{Math.round(sim.hitRate * 100)}% KV reuse</span>
                    <span className='chip'>paged pool · MoE-aware</span>
                  </div>
                </div>
                <div className='flow-arrow'>{I.down}</div>
                <div className='flow-step'>
                  <div className='flow-k'>3 · Confidence-gated parallel decode</div>
                  <div className='tok-row'>
                    {Array.from({ length: 12 }, (_, i) => (
                      <span key={i} className={'tok ' + (i < committed ? 'on' : 'off')} />
                    ))}
                  </div>
                  <div className='flow-t'>
                    Commits tokens above the confidence floor ({sim.confidenceFloor.toFixed(2)});
                    quasi-LR bias guards end-of-sequence overconfidence.
                  </div>
                </div>
                <div className='flow-arrow'>{I.down}</div>
                <div className='flow-step'>
                  <div className='flow-k'>Output</div>
                  <div className='flow-t mono' style={{ color: '#8FE7D8' }}>
                    {fmtInt(sim.tps)} tok/s · {sim.arRatio.toFixed(2)}× AR reference · 0 training steps
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id='dial' className='sec'>
          <div className='wrap'>
            <div className='kicker'>Endpoint dial</div>
            <h2>One knob per endpoint: accuracy vs latency</h2>
            <p className='lede'>
              Slide left for maximum accuracy — few tokens committed per denoising step. Slide right to
              lower the confidence floor and widen adaptive parallelism. Cache policy, step budget, and
              an optional certified turbo profile sit alongside the dial.
            </p>
            <div className='config-grid'>
              <div className='card ctl'>
                <div>
                  <div className='ctl-label'>Model</div>
                  <div className='model-grid'>
                    {MODELS.map((m) => (
                      <button
                        key={m.id}
                        type='button'
                        className={'m-btn' + (m.id === modelId ? ' on' : '')}
                        aria-pressed={m.id === modelId}
                        onClick={() => setModelId(m.id)}
                      >
                        <span className='m-name'>{m.name}</span>
                        <span className='m-arch'>{m.arch}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className='ctl-label'>Cache policy</div>
                  <div style={{ display: 'grid', gap: 8 }}>
                    {POLICIES.map((p) => (
                      <button
                        key={p.id}
                        type='button'
                        className={'pol' + (p.id === policyId ? ' on' : '')}
                        aria-pressed={p.id === policyId}
                        onClick={() => setPolicyId(p.id)}
                      >
                        <span className='pol-name'>{p.name}</span>
                        <span className='pol-src'>{p.source}</span>
                        <div className='pol-blurb'>{p.blurb}</div>
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className='ctl-label' htmlFor='dial-input'>
                    Accuracy ↔ latency dial
                  </label>
                  <input
                    id='dial-input'
                    type='range'
                    min={0}
                    max={100}
                    value={dial}
                    onChange={(e) => setDial(Number(e.target.value))}
                    style={{ width: '100%', accentColor: '#5EEAD4' }}
                  />
                  <div className='dial-ends'>
                    <span>Max accuracy</span>
                    <span>Max throughput</span>
                  </div>
                  <div className='dial-read'>
                    <span>
                      confidence floor <b className='mono'>{sim.confidenceFloor.toFixed(2)}</b>
                    </span>
                    <span>
                      avg tokens/step <b className='mono'>{sim.tokensPerStep.toFixed(1)}</b>
                    </span>
                  </div>
                </div>
                <div>
                  <div className='ctl-label'>Step budget · denoising steps</div>
                  <div className='seg'>
                    {STEP_OPTIONS.map((s) => (
                      <button
                        key={s}
                        type='button'
                        className={s === steps ? 'on' : ''}
                        aria-pressed={s === steps}
                        onClick={() => setSteps(s)}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className='switch-row'>
                    <input
                      type='checkbox'
                      checked={certified}
                      onChange={(e) => setCertified(e.target.checked)}
                    />
                    <span>
                      <b>Turbo tier</b> — certified step budget
                      <span className='pol-src'>coupled-GRPO calibration pass</span>
                      <div style={{ fontSize: 12.5, color: '#AFC2DF', marginTop: 2 }}>
                        Takes effect when the step budget is below 32.
                      </div>
                    </span>
                  </label>
                  {steps < 32 && !certified && (
                    <div className='warn-inline' style={{ marginTop: 10 }}>
                      {I.warn}
                      <span>
                        Uncertified low-step serving: expect a large, unbounded quality drop at {steps}{' '}
                        steps.
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className='res'>
                <div className='tiles'>
                  <div className='tile'>
                    <div className='tile-k'>Throughput</div>
                    <div className='tile-v mono'>
                      {fmtInt(sim.tps)}
                      <span className='unit'>tok/s</span>
                    </div>
                    <div className='tile-sub'>
                      {sim.vsVanilla.toFixed(1)}× vanilla dLLM · batch 16 · 1×H100
                    </div>
                    <span className={'chip ' + (sim.arRatio >= 1 ? 'good' : 'warn')}>
                      {sim.arRatio.toFixed(2)}× {model.arRef.name}
                    </span>
                  </div>
                  <div className='tile'>
                    <div className='tile-k'>Time to first token</div>
                    <div className='tile-v mono'>
                      {sim.ttft.toFixed(1)}
                      <span className='unit'>s</span>
                    </div>
                    <div className='tile-sub'>AR ref {sim.arTtft.toFixed(2)} s · multi-pass denoising</div>
                    <span className='chip warn'>AR-parity TTFT: open</span>
                  </div>
                  <div className='tile'>
                    <div className='tile-k'>Quality delta</div>
                    <div
                      className='tile-v mono'
                      style={{ color: sim.qualityDelta >= -0.5 ? '#8FE7D8' : '#FCD34D' }}
                    >
                      {signed(sim.qualityDelta)}
                      <span className='unit'>pts</span>
                    </div>
                    <div className='tile-sub'>suite average vs vanilla serving</div>
                    {steps < 32 ? (
                      <span className={'chip ' + (certified ? 'good' : 'warn')}>
                        {certified ? 'Turbo bound ' + signed(sim.stepQuality) + ' pts' : 'Unbounded drop'}
                      </span>
                    ) : (
                      <span className='chip'>Dial {dial}/100</span>
                    )}
                  </div>
                </div>

                <div className='res-card'>
                  <div className='res-head'>
                    <span className='res-title'>Trade-off curve — quality vs throughput</span>
                    <span className='res-note'>
                      {model.name} · {policy.name} · {steps} steps
                    </span>
                  </div>
                  <TradeoffChart model={model} policy={policy} steps={steps} certified={certified} sim={sim} />
                  <div className='legend'>
                    <span className='lg'>
                      <i style={{ background: '#8FE7D8' }} /> trade-off curve
                    </span>
                    <span className='lg'>
                      <i style={{ background: '#A5B4FC', height: 2 }} /> AR reference
                    </span>
                    <span className='lg'>
                      <i style={{ background: 'rgba(94,234,212,0.25)' }} /> at or above AR parity
                    </span>
                  </div>
                </div>

                <div className='two-col'>
                  <div className='res-card'>
                    <div className='res-head'>
                      <span className='res-title'>Benchmark projection</span>
                      <span className='res-note'>baseline → at current dial</span>
                    </div>
                    <BenchBars model={model} delta={sim.qualityDelta} />
                  </div>
                  <div className='res-card'>
                    <div className='res-head'>
                      <span className='res-title'>Endpoint definition</span>
                      <button type='button' className='copy-btn' onClick={copyCfg}>
                        {copied ? I.check : I.copy} {copied ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <pre className='cfg'>{cfg}</pre>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id='policies' className='sec'>
          <div className='wrap'>
            <div className='kicker'>Cache policies</div>
            <h2>Approximate caching is a convergent primitive</h2>
            <p className='lede'>
              Three independent groups publish training-free KV caching for diffusion LLMs. DiffServe
              ships all three as per-endpoint policies alongside the memory budget — pick per workload,
              swap without redeploying.
            </p>
            <div className='pol-grid'>
              {POLICIES.map((p) => (
                <div key={p.id} className={'card pol-card' + (p.id === policyId ? ' on' : '')}>
                  <div>
                    <div className='pol-name' style={{ fontSize: 16 }}>
                      {p.name}
                    </div>
                    <div className='pol-src' style={{ marginLeft: 0 }}>
                      {p.source}
                    </div>
                  </div>
                  <p className='pol-blurb' style={{ margin: 0 }}>
                    {p.blurb}
                  </p>
                  <div
                    className='mono'
                    style={{
                      fontSize: 12,
                      color: '#8FA3C4',
                      background: '#0A1222',
                      border: '1px solid #22304E',
                      borderRadius: 8,
                      padding: '8px 10px',
                    }}
                  >
                    {p.mechanism}
                  </div>
                  <div className='chips'>
                    <span className='chip'>≈{p.speed.toFixed(1)}× cache speedup</span>
                    <span className='chip'>{signed(p.quality)} pts quality</span>
                    <span className='chip'>{Math.round(p.hitRate * 100)}% KV reuse</span>
                  </div>
                  <button
                    type='button'
                    className='btn btn-ghost'
                    style={{ justifySelf: 'start', padding: '8px 14px', fontSize: 13.5 }}
                    onClick={() => setPolicyId(p.id)}
                  >
                    {p.id === policyId ? 'Active on endpoint' : 'Use this policy'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id='catalog' className='sec'>
          <div className='wrap'>
            <div className='kicker'>Model catalog</div>
            <h2>Open diffusion checkpoints, served on the stack</h2>
            <p className='lede'>
              LLaDA2.0-100B-flash reaches parity with Qwen3-30B-A3B-Instruct (73.18 vs 73.60 average) and
              beats AR peers on coding and agentic benchmarks. Rows below update live with your dial.
            </p>
            <div className='cat-list'>
              {MODELS.map((m) => {
                const s = simulate(m, policy, dial, steps, certified);
                return (
                  <div key={m.id} className={'cat-row' + (m.id === modelId ? ' on' : '')}>
                    <div style={{ flex: '1 1 230px', minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <b>{m.name}</b>
                        <span className={'chip' + (m.status === 'GA' ? ' good' : ' warn')}>{m.status}</span>
                      </div>
                      <div style={{ fontSize: 13, color: '#AFC2DF', marginTop: 2 }}>
                        {m.arch} · AR ref: {m.arRef.name}
                      </div>
                    </div>
                    <div className='cat-benches' style={{ flex: '1 1 190px' }}>
                      {m.benches.slice(0, 3).map((b) => (
                        <span key={b.label} className='chip'>
                          {b.label} {b.score.toFixed(1)}
                        </span>
                      ))}
                    </div>
                    <div className='mono cat-tps' style={{ flex: '0 1 200px' }}>
                      {fmtInt(m.baseTps)} → <b style={{ color: '#5EEAD4' }}>{fmtInt(s.tps)}</b> tok/s
                    </div>
                    <button
                      type='button'
                      className='btn btn-ghost cat-btn'
                      onClick={() => {
                        setModelId(m.id);
                        go('dial');
                      }}
                    >
                      Configure
                    </button>
                  </div>
                );
              })}
            </div>
            <p className='res-note' style={{ marginTop: 12 }}>
              Vanilla → DiffServe at your current dial · batch 16 · 1×H100 · LLaDA2.0-100B-flash benchmarks
              as published, other rows illustrative.
            </p>
          </div>
        </section>

        <section id='turbo' className='sec'>
          <div className='wrap'>
            <div className='kicker'>Optional add-on</div>
            <h2>Turbo tier: certified low-step serving</h2>
            <p className='lede'>
              Halving denoising steps is where raw dLLM checkpoints fall apart. The turbo tier runs a
              short coupled-GRPO calibration pass at your target step budget, then ships a certified
              step-latency profile the engine consumes — a bounded, measured quality drop instead of a
              gamble. The core stack stays training-free.
            </p>
            <div className='turbo-grid'>
              <div className='card' style={{ padding: 20 }}>
                <div className='res-title' style={{ marginBottom: 12 }}>
                  What the pass delivers
                </div>
                <ul className='tick-list'>
                  <li>
                    {I.check}
                    <span>
                      A short coupled-GRPO run on <b>your checkpoint</b>, at <b>your</b> target step
                      budget.
                    </span>
                  </li>
                  <li>
                    {I.check}
                    <span>
                      A certified step-latency profile: step budget, confidence floors, measured quality
                      bound.
                    </span>
                  </li>
                  <li>
                    {I.check}
                    <span>
                      Serving-parameter certification only — deliberately not a general post-training
                      service.
                    </span>
                  </li>
                </ul>
                <div className='callout'>
                  {I.warn}
                  <span>
                    <b>Evidence base is narrow.</b> The step-halving robustness result comes from a 7B,
                    code-only prototype. Non-code domains, larger checkpoints, and coupled-GRPO stability
                    are unvalidated — the turbo tier is piloted and priced accordingly.
                  </span>
                </div>
              </div>
              <div className='card' style={{ padding: 20 }}>
                <div className='res-head'>
                  <span className='res-title'>Step-budget profiles</span>
                  <span className='res-note'>
                    live · {model.name} · dial {dial}
                  </span>
                </div>
                <div className='turbo-table'>
                  <div className='trow head'>
                    <span>Profile</span>
                    <span>Steps</span>
                    <span>Throughput</span>
                    <span>Quality Δ</span>
                  </div>
                  {TURBO_ROWS.map((r) => {
                    const s = simulate(model, policy, dial, r.steps, r.certified);
                    return (
                      <div key={r.name} className={'trow' + (r.hot ? ' hot' : '')}>
                        <span className='t-name'>
                          {r.name}
                          <em>{r.note}</em>
                        </span>
                        <span className='mono'>{r.steps}</span>
                        <span className='mono'>{fmtInt(s.tps)} tok/s</span>
                        <span
                          className='mono'
                          style={{ color: s.qualityDelta <= -3 ? '#FCD34D' : '#8FE7D8' }}
                        >
                          {signed(s.qualityDelta)} pts
                        </span>
                      </div>
                    );
                  })}
                </div>
                <p className='res-note' style={{ marginTop: 12 }}>
                  Certification bounds the drop at half steps; without it, quality falls off a cliff.
                  Toggle the turbo tier in the dial above to see both live.
                </p>
              </div>
            </div>
          </div>
        </section>

        <section id='limits' className='sec'>
          <div className='wrap'>
            <div className='kicker'>Honest bounds</div>
            <h2>Where the claim stops — and what's still open</h2>
            <div className='limits-grid'>
              <div className='card' style={{ padding: 22 }}>
                <div className='res-title' style={{ marginBottom: 8 }}>
                  AR-competitive, not AR-beating
                </div>
                <p style={{ color: '#C3D2EA', fontSize: 14.5, margin: '0 0 14px' }}>
                  Training-free acceleration closes most of the speed gap. Distilled hybrids (D2F:
                  block-wise autoregressive generation plus inter-block parallel decoding) are strictly
                  faster than same-size AR models — 2.5× over LLaMA3/Qwen2.5 on GSM8K — but that is a
                  distillation workload, not a serving stack. DiffServe's advantage is the
                  zero-retraining on-ramp for vanilla dLLM checkpoints.
                </p>
                <div className='chips'>
                  <span className='chip'>27.6× vs vanilla dLLM · training-free</span>
                  <span className='chip'>2.5× vs AR · requires distillation</span>
                </div>
              </div>
              <div className='card' style={{ padding: 22 }}>
                <div className='res-title' style={{ marginBottom: 4 }}>
                  Open questions, published with every endpoint
                </div>
                {OPEN_QS.map(([k, v], i) => (
                  <div className='oq' key={k}>
                    <span className='oq-k mono'>{i + 1}</span>
                    <span>
                      <b>{k}.</b> {v}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section id='pilot' className='wrap'>
          <div className='card pilot-card'>
            <div className='kicker'>Ship it this quarter</div>
            <h2>Be first to serve diffusion LLMs at AR throughput.</h2>
            <p>
              Drop DiffServe into your vLLM/SGLang-class engine, add LLaDA2.0 and Dream to the catalog,
              and give every endpoint the dial.
            </p>
            <button
              type='button'
              className='btn btn-primary'
              data-cta='book-pilot'
              onClick={() => setPiloted(true)}
            >
              Book a serving pilot {I.arrow}
            </button>
            {piloted && (
              <p className='res-note' style={{ marginTop: 14, color: '#8FE7D8' }}>
                Noted — in the real product this reaches your inference-platform onboarding. This
                prototype stores nothing.
              </p>
            )}
            <p className='fine'>
              Prototype demo. Runtime numbers are simulated from published results — Fast-dLLM,
              FreeCache, d²Cache, APD, Guided Diffusion, FlashDLM, DiffuCoder, D2F — and LLaDA2.0
              reported benchmarks. Not affiliated with the cited research groups.
            </p>
          </div>
        </section>
      </main>

      <footer className='foot'>
        <div className='wrap foot-in'>
          <span>DiffServe — cache-and-decode serving for masked-diffusion LLMs</span>
          <span>LLaDA 1.5 / 2.0 · Dream · vLLM & SGLang-class engines</span>
        </div>
      </footer>
    </div>
  );
}
