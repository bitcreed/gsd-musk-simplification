'use strict';

// Claude Code transcript reader: ~/.claude/projects/<slug>/<session>.jsonl plus
// <session>/subagents/agent-<id>.jsonl (+ agent-<id>.meta.json). Produces per-message token
// records attributed to a bucket (agent type or orchestrator:<command>), phase, plan and quick task.

const path = require('node:path');
const { normPhase, planKey } = require('./planning.cjs');

function projectSlug(cwd) {
  return path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-');
}

// Claude Code keeps its config, transcripts included, in $CLAUDE_CONFIG_DIR when set, else ~/.claude.
function transcriptDir(deps, cwd) {
  const configDir = String((deps.env || {}).CLAUDE_CONFIG_DIR || '').trim();
  return path.join(configDir || path.join(deps.homedir(), '.claude'), 'projects', projectSlug(cwd));
}

// The project's own dir plus candidate dirs of Claude Code worktrees under it
// (<cwd>/.claude/worktrees/*), which Claude Code files under their own slug. The slug is lossy
// (`/a/.claude/worktrees/x` and `/a--claude-worktrees-x` share it), so a candidate is only a
// candidate: scan() keeps a session only when its recorded cwd lies in the project (provenance).
function transcriptDirs(deps, cwd) {
  const main = transcriptDir(deps, cwd);
  const prefix = path.basename(main) + '--claude-worktrees-';
  let sib = [];
  try { sib = deps.fs.readdirSync(path.dirname(main)).filter((n) => n.startsWith(prefix)).sort(); } catch { /* none */ }
  return [main, ...sib.map((n) => path.join(path.dirname(main), n))];
}

// Dirs of the project's ancestors, nearest first, up to but not including $HOME (and never the
// filesystem root). A session started in a workspace root that works on the project through
// subagents is filed there; scan() takes from it only what provably belongs to the project.
function ancestorDirs(deps, cwd) {
  const home = path.resolve(deps.homedir());
  const out = [];
  for (let p = path.resolve(cwd), up = path.dirname(p); up !== p; p = up, up = path.dirname(p)) {
    if (up === home || up === path.parse(up).root) break;
    out.push(transcriptDir(deps, up));
  }
  return out;
}

// A test for the project's absolute path in free text, as a whole path: `/ws/app` and
// `/ws/app/x` match, `/ws/app2`, `/ws/app-old` and `/x/ws/app` do not.
function mentionsPath(project) {
  const esc = project.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?<![\\w.~/-])${esc}(?![\\w-]|\\.[\\w-])`);
  return (text) => re.test(String(text || ''));
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c) => (c && c.type === 'text' ? c.text : '')).join('\n');
  return '';
}

const PHASE_NUM = '(\\d+(?:\\.\\d+)*)';
const QUICK_ID = '\\d{6}-[a-z0-9]{3}';

// The workstream a command, prompt or call names: `--ws <name>` first, then a path into a live
// (.planning/workstreams/<ws>/) or archived (milestones/ws-<ws>-<date>/) workstream.
const WS_NAME = '[A-Za-z0-9_][A-Za-z0-9_.-]*';
const WS_ARG = new RegExp(`--ws(?:=|\\s+)["'\`]?(${WS_NAME})`);
const WS_SOURCES = [WS_ARG, new RegExp(`\\.planning\\/workstreams\\/(${WS_NAME})\\/`), new RegExp(`milestones\\/ws-(${WS_NAME}?)-\\d{4}-\\d{2}-\\d{2}\\/`)];
const cleanWs = (w) => (w ? w.replace(/\.+$/, '') || null : null);
function wsOf(text) {
  for (const re of WS_SOURCES) { const m = String(text || '').match(re); if (m) return cleanWs(m[1]); }
  return null;
}
const GSD_CALL = /(?:gsd-tools(?:\.cjs)?|\bgsd_run|\$\{?GSD_TOOLS\}?)/;

// Phase / plan / quick id from a spawn description + prompt. The description is the most
// specific signal (e.g. "Execute plan 04 of phase 11"), so it wins over paths in the prompt.
function attribute(description, prompt) {
  const desc = description || '';
  const text = prompt || '';
  let phase = null;
  let plan = null;
  const disp = text.match(/\[gsd:dispatch phase="([^"]+)"(?: plan="([^"]+)")?/);
  if (disp) {
    phase = normPhase(disp[1]);
    const pm = disp[2] && disp[2].match(/^(\d+(?:\.\d+)*)-(\d+)$/);
    if (pm) plan = planKey(pm[1], pm[2]);
  }
  for (const src of [desc, text.slice(0, 4000)]) {
    if (!plan) {
      const a = src.match(new RegExp(`\\bplan\\s+(\\d+)\\s+of\\s+phase\\s+${PHASE_NUM}`, 'i'));
      const b = src.match(new RegExp(`\\bplan\\s+${PHASE_NUM}-(\\d+)\\b`, 'i'));
      if (a) plan = planKey(a[2], a[1]);
      else if (b) plan = planKey(b[1], b[2]);
    }
    if (!phase) {
      const m = src.match(new RegExp(`\\bphase\\s+${PHASE_NUM}\\b`, 'i'));
      if (m) phase = normPhase(m[1]);
    }
  }
  if (!plan) {
    const files = [...new Set([...text.matchAll(/\b(\d+(?:\.\d+)*)-(\d+)-PLAN\.md\b/g)].map((m) => planKey(m[1], m[2])))];
    if (files.length === 1) plan = files[0];
  }
  if (!phase) {
    const m = text.match(/phases\/(\d+(?:\.\d+)*)-/);
    if (m) phase = normPhase(m[1]);
  }
  if (plan && !phase) phase = plan.split('-')[0];
  const head = desc + '\n' + text.slice(0, 4000);
  // /gsd-quick-batch names the item first: "Execute 260901-ab1: ..." (description), "Item quick
  // id: 260901-ab1" (planner, checker) or "Execute quick-batch item 260901-ab1" (executor). Its
  // planner prompt also lists every item of the batch, so these win over the first id seen.
  const q = desc.match(new RegExp(`^\\w+\\s+(${QUICK_ID}):`)) ||
    text.slice(0, 4000).match(new RegExp(`\\b(?:item quick id:\\W*|quick-batch item\\s+)(${QUICK_ID})\\b`, 'i')) ||
    head.match(new RegExp(`quick\\/(${QUICK_ID})\\b`)) ||
    head.match(new RegExp(`\\bquick task:?\\s+(${QUICK_ID}|[a-z0-9]{3})\\b`, 'i'));
  return { phase, plan, quick: q ? q[1] : null, ws: wsOf(head) };
}

// Opening tags of musk's own fragments (<musk>, <musk_lean>, ...). Seeing one in a transcript is
// the evidence that a fragment was injected there. `<musk ceremony="lean"/>` does not match.
const MUSK_TAG = /<(musk[a-z_]*)>/g;
const isMuskCmd = (cmd) => /^\/(gsd-)?musk-/.test(cmd || '');
// GSD skills that musk's own skills invoke (skills/*/SKILL.md); inside a musk run they are musk's.
const MUSK_NESTED = new Set(['/gsd-phase', '/gsd-capture', '/gsd-review-backlog']);
// Every way a prompt calls gsd-tools: `gsd-tools[.cjs] musk`, the host's `gsd_run musk` wrapper
// and `"$GSD_TOOLS" musk`.
const MUSK_WORK = /(?:gsd-tools(?:\.cjs)?|\bgsd_run|\$\{?GSD_TOOLS\}?)[^\s|;&]*\s+musk\s|\.planning\/musk\//;
// A message the user typed, not a skill body, compaction summary, task notification or command echo.
const isHuman = (o, t) => !o.isMeta && !o.isCompactSummary && !o.toolUseResult && t.trim() !== ''
  && !/^\s*<(task-notification|local-command|command-|system-reminder|bash-)/.test(t)
  && !/^This session is being continued from a previous conversation/.test(t);

// Which messages count for a phase. Snapshot rows record it, so that one from before a fix is not
// taken for a fuller measurement: raise it with every change that takes tokens from a phase.
// 2: only the commands below take a phase from their arguments.
const ATTRIBUTION = 2;

// Commands whose arguments name a phase. Any other command's are free text or its own numbers
// ("fix 2 typos", `--jobs 3`).
const PHASE_CMD = /^(?:gsd-(?:.*-)?phase|gsd-(?:verify-work|code-review(?:-fix)?|list-phase-assumptions|ui-review|eval-review|add-tests|review|plan-review-convergence|autonomous|ship|extract-learnings)|(?:gsd-)?musk-(?:roadmap|audit))$/;
function commandSwitch(name, args) {
  const n = String(name || '').replace(/^\//, '');
  if (!/^(gsd|musk)-/.test(n)) return null;
  const a = String(args || '');
  const wm = a.match(WS_ARG);
  const takes = PHASE_CMD.test(n);
  const flag = takes || n === 'gsd-undo' ? a.match(/--phase(?:=|\s+)(\S+)/) : null; // undo also takes --last N
  const tok = flag ? flag[1] : takes ? (wm ? a.replace(wm[0], ' ') : a).split(/\s+/).find((t) => normPhase(t)) : null;
  return { cmd: '/' + n, phase: tok ? normPhase(tok) : null, ws: wm ? cleanWs(wm[1]) : null };
}

// One jsonl file -> { msgs, spawns, spawnSegs, links, prompt, events, tags, segTags }.
//
// Segments: a recognised command or skill starts a segment that lasts until the next one. A musk
// run is bounded instead: it ends after its `musk commit` call, or at a human message whose reply
// does no musk work (no `gsd-tools musk` call, nothing written under .planning/musk/). A reply that
// does musk work means the message answered musk's question, and the run continues. When the run
// ends, the segment it interrupted resumes (a musk skill invoked inside a command keeps that
// command's phase), so the host work after a musk run is not charged to musk. The commit may run in
// a spawned agent: the run also ends when an agent in `committers` (its spawn tree ran `musk
// commit`) finishes. A GSD skill that musk's own skills invoke (MUSK_NESTED: applying or restoring
// a cut) does not start a segment: the run owns it, and its later musk work and commit stay in the
// run. Any other command ends the run.
//
// `keepCwd(cwd)` (a session filed under an ancestor's dir): only lines whose own cwd passes it
// contribute messages, command events and fragment tags; segments still follow every line.
// `cwdTest(cwd)`: sets `cwdHit` when any line's cwd passes it. `text`: the file's content, if read.
function parseFile(deps, file, { since, isSub, committers, keepCwd, cwdTest, text }) {
  if (text == null) { try { text = deps.fs.readFileSync(file, 'utf8'); } catch { return null; } }
  const msgs = new Map(); // message.id -> record (last streamed chunk wins)
  const spawns = {}; // tool_use id -> Agent input
  const spawnSegs = {}; // tool_use id -> segment the spawn was made in
  const links = {}; // agentId -> tool_use id
  const events = []; // command/skill switches
  const tags = new Set(); // musk fragment tags seen anywhere in the file
  const segTags = {}; // segment idx -> Set of musk fragment tags seen in it
  let counter = 0;
  let pending = null; // after a human message in a musk run: { seg: the musk run, ids: messages since }
  let seg = { cmd: null, phase: null, ws: null, idx: 0 };
  let fileWs = null; // the first workstream the file names in a command or gsd-tools call
  const enter = (sw, ts, viaSkill) => {
    const musk = isMuskCmd(sw.cmd);
    const outer = musk ? (isMuskCmd(seg.cmd) ? seg.outer : seg) : null;
    const inherit = musk && viaSkill && seg.cmd && !isMuskCmd(seg.cmd);
    seg = { cmd: sw.cmd, phase: sw.phase || (inherit ? seg.phase : null), ws: sw.ws || (inherit ? seg.ws : null), idx: ++counter, outer };
    fileWs = fileWs || seg.ws;
    pending = null;
    if (kept) events.push({ cmd: sw.cmd, phase: seg.phase, ws: seg.ws, idx: seg.idx, ts });
  };
  const leave = () => { if (seg.outer) seg = seg.outer; };
  let prompt = null;
  let cwd = null; // first recorded working directory: where the session ran
  let ranCommit = false; // a `musk commit` call anywhere in the file
  let cwdHit = false; // some line's cwd passed cwdTest
  let kept = true; // the current line passes keepCwd
  let first = true;
  for (const line of text.split('\n')) {
    if (!line) continue;
    if (!cwd && line.includes('"cwd"')) { try { cwd = JSON.parse(line).cwd || null; } catch { /* torn line */ } }
    if (cwdTest && !cwdHit && line.includes('"cwd"')) {
      const cm = line.match(/"cwd":"((?:[^"\\]|\\.)*)"/);
      try { cwdHit = Boolean(cm && cwdTest(JSON.parse(`"${cm[1]}"`))); } catch { /* torn line */ }
    }
    const hasTag = line.includes('<musk');
    const human = (pending || isMuskCmd(seg.cmd)) && line.includes('"type":"user"') && !line.includes('"tool_use_id"');
    const want = first || hasTag || human || line.includes('"type":"assistant"') || line.includes('<command-name>') || line.includes('"agentId"');
    if (!want) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (isSub && first && o.type === 'user') prompt = textOf(o.message && o.message.content);
    first = false;
    kept = !keepCwd || keepCwd(o.cwd);
    const ts = o.timestamp || null;
    if (hasTag && kept) {
      for (const m of line.matchAll(MUSK_TAG)) {
        tags.add(m[1]);
        (segTags[seg.idx] || (segTags[seg.idx] = new Set())).add(m[1]);
      }
    }
    if (o.type === 'user') {
      const t = textOf(o.message && o.message.content);
      const cn = t.match(/<command-name>([^<]+)<\/command-name>/);
      const sw = cn && commandSwitch(cn[1], (t.match(/<command-args>([^<]*)<\/command-args>/) || [])[1]);
      if (sw) enter(sw, ts, false);
      else if (human && isHuman(o, t)) {
        if (pending) pending = null; // two human messages without musk work: the run is over
        else if (seg.outer) { pending = { seg, ids: [] }; seg = seg.outer; }
      }
      const tur = o.toolUseResult;
      const c0 = Array.isArray(o.message && o.message.content) ? o.message.content.find((c) => c && c.type === 'tool_result') : null;
      if (tur && tur.agentId && c0) links[tur.agentId] = c0.tool_use_id;
      // A child that committed has finished: its sync result, or the notification of an async one.
      if (committers && committers.size && isMuskCmd(seg.cmd)) {
        const done = (tur && tur.agentId && !tur.isAsync && tur.status !== 'async_launched' && tur.agentId)
          || (/^\s*<task-notification>/.test(t) && (t.match(/<task-id>([^<]+)<\/task-id>/) || [])[1]);
        if (done && committers.has(done)) leave();
      }
      continue;
    }
    if (o.type !== 'assistant' || !o.message) continue;
    const m = o.message;
    const u = m.usage;
    if (u && m.id && kept && !(since && ts && ts < since)) {
      const prev = msgs.get(m.id);
      msgs.set(m.id, {
        id: m.id,
        ts: prev ? prev.ts : ts,
        tokens: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0),
        cache_read: u.cache_read_input_tokens || 0,
        seg: prev ? prev.seg : seg,
      });
      if (pending && !prev) pending.ids.push(m.id);
    }
    let committed = false;
    for (const c of Array.isArray(m.content) ? m.content : []) {
      if (!c || c.type !== 'tool_use') continue;
      if (pending && MUSK_WORK.test(JSON.stringify(c.input || {}))) {
        for (const id of pending.ids) if (msgs.has(id)) msgs.get(id).seg = pending.seg;
        seg = pending.seg;
        pending = null;
      }
      if ((c.name === 'Agent' || c.name === 'Task') && c.input) { spawns[c.id] = c.input; spawnSegs[c.id] = { cmd: seg.cmd, idx: seg.idx }; }
      if (c.name === 'Skill' && c.input) {
        const sw = commandSwitch(c.input.skill, c.input.args);
        if (sw && !(isMuskCmd(seg.cmd) && MUSK_NESTED.has(sw.cmd))) enter(sw, ts, true);
      }
      // A gsd-tools call with --ws names the segment's workstream when its command did not.
      if (c.name === 'Bash' && c.input && !seg.ws && GSD_CALL.test(String(c.input.command || ''))) {
        seg.ws = cleanWs((String(c.input.command).match(WS_ARG) || [])[1]);
        fileWs = fileWs || seg.ws;
      }
      if (c.name === 'Bash' && c.input && /\bmusk commit\b/.test(String(c.input.command || ''))) {
        ranCommit = true;
        if (isMuskCmd(seg.cmd)) committed = true;
      }
    }
    if (committed) leave(); // the commit call itself still belongs to the musk run
  }
  return { msgs: [...msgs.values()], spawns, spawnSegs, links, prompt, cwd, cwdHit, ranCommit, events, tags, segTags, fileWs };
}

function readJson(deps, file) {
  try { return JSON.parse(deps.fs.readFileSync(file, 'utf8')); } catch { return null; }
}

// Is `p` the directory `root` or inside it?
const within = (p, root) => {
  const rel = path.relative(root, path.resolve(p));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

// Scan one project's transcript dir (or several: the project's and its worktrees'). Returns null
// when none of them exists. With `project`, the first dir is the project's own and the rest are
// worktree candidates: a session counts only when its recorded cwd is in the project (the own dir;
// a session without a cwd is kept there) or under <project>/.claude/worktrees (the candidates).
// `ancestors`: dirs of the project's ancestors (ancestorDirs()), scanned last and only for what
// belongs to the project (scanAncestor()); a session or dir already seen is not read again.
// `dirsUsed` lists the project and worktree dirs that contributed a session; `ancestorSessions`
// counts the sessions taken from ancestor dirs.
function scan(deps, dirs, { since, known, project, ancestors = [] } = {}) {
  const files = [];
  let found = false;
  const dirsUsed = [];
  const seenDirs = new Set();
  const seenSessions = new Set();
  [].concat(dirs).forEach((dir, i) => {
    seenDirs.add(path.resolve(dir));
    let entries;
    try { entries = deps.fs.readdirSync(dir); } catch { return; }
    found = true;
    let accept = null;
    if (project && i === 0) accept = (cwd) => !cwd || within(cwd, project);
    else if (project) accept = (cwd) => !!cwd && within(cwd, path.join(project, '.claude', 'worktrees'));
    if (scanDir(deps, dir, entries, files, since, accept, seenSessions)) dirsUsed.push(dir);
  });
  let ancestorSessions = 0;
  if (project) {
    for (const dir of ancestors) {
      if (seenDirs.has(path.resolve(dir))) continue;
      seenDirs.add(path.resolve(dir));
      let entries;
      try { entries = deps.fs.readdirSync(dir); } catch { continue; }
      ancestorSessions += scanAncestor(deps, dir, entries, files, since, project, seenSessions);
    }
  }
  if (!found && !ancestorSessions) return null;
  return { ...link(files, known), dirsUsed, ancestorSessions };
}

function scanDir(deps, dir, entries, files, since, accept, seenSessions) {
  let used = false;
  for (const e of entries.filter((n) => n.endsWith('.jsonl')).sort()) {
    const session = e.replace(/\.jsonl$/, '');
    const main = parseFile(deps, path.join(dir, e), { since, isSub: false });
    if (accept && !accept(main && main.cwd)) continue;
    used = true;
    if (seenSessions) seenSessions.add(session);
    const subDir = path.join(dir, session, 'subagents');
    let subs = [];
    try { subs = deps.fs.readdirSync(subDir); } catch { /* no subagents */ }
    const parsedSubs = [];
    for (const s of subs.filter((n) => /^agent-.+\.jsonl$/.test(n)).sort()) {
      const agentId = s.replace(/^agent-|\.jsonl$/g, '');
      const file = path.join(subDir, s);
      const parsed = parseFile(deps, file, { since, isSub: true });
      if (parsed) parsedSubs.push({ agentId, file, parsed });
    }
    pushSession(deps, files, session, path.join(dir, e), main, parsedSubs, subDir, { since, isSub: false });
  }
  return used;
}

// Sessions in an ancestor's dir, kept only for the project (`project`, an absolute path):
// - the main file contributes the messages whose own line's cwd lies in the project;
// - a subagent counts whole when one of its lines has a cwd in the project, when its spawn prompt
//   or description names the project's path (mentionsPath()), or when the subagent that spawned
//   it counts [inferred: a kept agent's children do its work, as ownership follows the spawn graph];
// - everything else is skipped. A session with nothing kept is not used. -> sessions used.
function scanAncestor(deps, dir, entries, files, since, project, seenSessions) {
  const inProject = (cwd) => !!cwd && within(cwd, project);
  const mentions = mentionsPath(project);
  const needle = JSON.stringify(project).slice(1, -1); // as the path appears inside a jsonl line
  const read = (f) => { try { return deps.fs.readFileSync(f, 'utf8'); } catch { return null; } };
  let used = 0;
  for (const e of entries.filter((n) => n.endsWith('.jsonl')).sort()) {
    const session = e.replace(/\.jsonl$/, '');
    if (seenSessions.has(session)) continue;
    const mainFile = path.join(dir, e);
    const mainText = read(mainFile);
    if (mainText == null) continue;
    const subDir = path.join(dir, session, 'subagents');
    let names = [];
    try { names = deps.fs.readdirSync(subDir).filter((n) => /^agent-.+\.jsonl$/.test(n)).sort(); } catch { /* no subagents */ }
    const subTexts = names.map((n) => ({ agentId: n.replace(/^agent-|\.jsonl$/g, ''), file: path.join(subDir, n), text: read(path.join(subDir, n)) }))
      .filter((s) => s.text != null);
    // Nothing in the session names the project's path: no line ran there and no prompt names it.
    if (!mainText.includes(needle) && !subTexts.some((s) => s.text.includes(needle))) continue;
    const mainOpts = { since, isSub: false, keepCwd: inProject };
    const main = parseFile(deps, mainFile, { ...mainOpts, text: mainText });
    if (!main) continue;
    const all = subTexts.map((s) => ({ ...s, parsed: parseFile(deps, s.file, { since, isSub: true, cwdTest: inProject, text: s.text }) }))
      .filter((s) => s.parsed);
    const spawns = Object.assign({}, main.spawns, ...all.map((s) => s.parsed.spawns));
    const links = Object.assign({}, main.links, ...all.map((s) => s.parsed.links));
    const keep = new Set();
    for (const s of all) {
      const meta = readJson(deps, path.join(subDir, `agent-${s.agentId}.meta.json`)) || {};
      const spawn = spawns[meta.toolUseId || links[s.agentId]] || {};
      if (s.parsed.cwdHit || [s.parsed.prompt, spawn.prompt, meta.description, spawn.description].some(mentions)) keep.add(s.agentId);
      s.parent = meta.parentAgentId || null;
    }
    // Without meta.parentAgentId, the parent is the subagent whose transcript holds the child's result.
    const byId = new Map(all.map((s) => [s.agentId, s]));
    for (const s of all) {
      for (const child of Object.keys(s.parsed.links)) {
        const c = byId.get(child);
        if (c && !c.parent) c.parent = s.agentId;
      }
    }
    for (let grew = true; grew;) {
      grew = false;
      for (const s of all) if (!keep.has(s.agentId) && s.parent && keep.has(s.parent)) { keep.add(s.agentId); grew = true; }
    }
    const kept = all.filter((s) => keep.has(s.agentId));
    if (!main.msgs.length && !kept.length) continue;
    seenSessions.add(session);
    used++;
    pushSession(deps, files, session, mainFile, main, kept, subDir, mainOpts);
  }
  return used;
}

// Adds a session's main file and its subagents to `files`, reading again the files that spawned an
// agent whose spawn tree ran `musk commit`: its finishing ends the spawner's musk run.
function pushSession(deps, files, session, mainFile, main, parsedSubs, subDir, mainOpts) {
  const committers = committedTree(parsedSubs);
  const again = (f) => committers.size && Object.keys(f.links).some((a) => committers.has(a));
  let mainF = main;
  if (main && again(main)) mainF = parseFile(deps, mainFile, { ...mainOpts, committers });
  if (mainF) files.push({ kind: 'main', session, key: session, ...mainF });
  for (const { agentId, file, parsed } of parsedSubs) {
    const p = again(parsed) ? parseFile(deps, file, { since: mainOpts.since, isSub: true, committers }) || parsed : parsed;
    const meta = readJson(deps, path.join(subDir, `agent-${agentId}.meta.json`)) || {};
    files.push({ kind: 'sub', session, agentId, key: `${session}/${agentId}`, meta, ...p });
  }
}

// agentIds whose own transcript, or a descendant's, ran `musk commit`.
function committedTree(subs) {
  const out = new Set(subs.filter((s) => s.parsed.ranCommit).map((s) => s.agentId));
  for (let grew = true; grew;) {
    grew = false;
    for (const s of subs) {
      if (out.has(s.agentId) || !Object.keys(s.parsed.links).some((a) => out.has(a))) continue;
      out.add(s.agentId);
      grew = true;
    }
  }
  return out;
}

const QUICK_CMD = '/gsd-quick';
const QUICK_BATCH_CMD = '/gsd-quick-batch';
const PHASE_AGENTS = /^gsd-(executor|planner|plan-checker|verifier|phase-researcher|pattern-mapper|code-reviewer|code-fixer)$/;
// An agent doing host work: a phase agent type, a description naming a phase, plan or milestone
// step ("Execute Phase 31", "Plan 31 gap closure", "Complete milestone v2"), or a prompt that runs
// a phase or milestone command (`/gsd-quick` also matches `/gsd-quick-batch`: host work too).
const phaseWork = (f) => PHASE_AGENTS.test(f.agentType)
  || /\b(phase|plan)\s+\d|\b(complete|new|audit)\s+milestone\b/i.test(f.description || '')
  || /\/gsd-(discuss|plan|execute|verify|validate|secure|code-review|ui)-phase\b|\/gsd-verify-work\b|\/gsd-quick\b|\/gsd-autonomous\b|\/gsd-(complete|new|audit)-milestone\b/.test((f.spawnPrompt || '').slice(0, 4000));
const segmented = (f) => f.kind !== 'sub' || !/^gsd-/.test(f.agentType);

function link(files, known) {
  // Link subagents to their spawning Agent tool_use (fallback when meta.json lacks fields).
  const spawnById = {};
  const spawnOwner = {}; // tool_use id -> { key, seg } of the file and segment that spawned it
  const linkByAgent = {};
  for (const f of files) {
    Object.assign(spawnById, f.spawns);
    for (const [tu, seg] of Object.entries(f.spawnSegs)) spawnOwner[tu] = { key: f.key, seg };
    for (const [aid, tu] of Object.entries(f.links)) linkByAgent[`${f.session}/${aid}`] = tu;
  }
  const byKey = new Map(files.map((f) => [f.key, f]));
  for (const f of files) {
    if (f.kind !== 'sub') continue;
    f.tu = f.meta.toolUseId || linkByAgent[f.key];
    const spawn = (f.tu && spawnById[f.tu]) || {};
    f.agentType = f.meta.agentType || spawn.subagent_type || 'unknown';
    f.description = f.meta.description || spawn.description || '';
    f.spawnPrompt = f.prompt || spawn.prompt || '';
    f.attr = attribute(f.description, f.spawnPrompt);
    f.attr.ws = f.attr.ws || f.fileWs || null;
    const so = f.tu && spawnOwner[f.tu];
    const spawner = so && byKey.get(so.key);
    f.parentKey = f.meta.parentAgentId ? `${f.session}/${f.meta.parentAgentId}` : (spawner && spawner.kind === 'sub' ? spawner.key : null);
  }

  // Ownership follows the spawn graph, whatever an agent's role or the ids its prompt mentions.
  // A musk run owns its segment and every agent spawned in it, down to grandchildren: they do
  // musk's work. A /gsd-quick segment owns its agents the same way, so a quick task is one sample.
  // A /gsd-quick-batch segment owns its agents as a batch run; each agent belongs to the item whose
  // quick id it names (ownerOf), and the run's other tokens (the orchestrator, an agent naming no
  // item) carry `batch` and no `quick`: calibrate splits them over the run's items.
  const segOwner = (f, seg) => {
    if (seg && isMuskCmd(seg.cmd)) return { musk: { bucket: `orchestrator:${seg.cmd}`, run: `${f.key}#${seg.idx}` } };
    const own = f.kind === 'sub' ? ownerOf(f) : null;
    if (own && own.quick) return own;
    if (seg && seg.cmd && segmented(f) && !MUSK_NESTED.has(seg.cmd)) {
      // The agent's own GSD command (not one musk invokes) is host work, even under a musk run.
      if (seg.cmd === QUICK_CMD) return { quick: `${f.key}#${seg.idx}` };
      return seg.cmd === QUICK_BATCH_CMD ? { batch: `${f.key}#${seg.idx}` } : null;
    }
    return own;
  };
  function ownerOf(f) {
    if (f.owner !== undefined) return f.owner;
    f.owner = null; // cycle guard
    const so = f.tu && spawnOwner[f.tu];
    const spawner = so && byKey.get(so.key);
    const own = spawner ? segOwner(spawner, so.seg) : null;
    // musk's skills spawn no agents for phase work: one that does it belongs to the host.
    if (own && own.musk && phaseWork(f)) f.owner = null;
    // A batch agent belongs to the item it names; one naming none stays batch overhead.
    else if (own && own.batch && !own.quick) f.owner = f.attr.quick ? { batch: own.batch, quick: f.attr.quick } : own;
    else f.owner = own;
    return f.owner;
  }
  const quickAlias = {}; // quick id from a prompt -> the /gsd-quick segment it ran in
  for (const f of files) {
    const own = f.kind === 'sub' && ownerOf(f);
    if (!own || !own.quick) continue;
    if (f.attr.quick && f.attr.quick !== own.quick) quickAlias[f.attr.quick] = own.quick;
    f.attr.quick = own.quick;
  }
  // Nested agents inherit what their own spawn prompt does not say: the workstream first, since it
  // decides which phases are valid; then the phase, plan and quick task. An agent that names a
  // phase keeps its own, also when that phase is unknown (dropped): it never takes its parent's.
  const resolveWs = (f, depth = 0) => {
    if (f.wsResolved || depth > 20) return f.attr.ws;
    const parent = f.parentKey && byKey.get(f.parentKey);
    if (!f.attr.ws && parent) f.attr.ws = resolveWs(parent, depth + 1) || null;
    f.wsResolved = true;
    return f.attr.ws;
  };
  const resolve = (f, depth = 0) => {
    if (f.resolved || depth > 20) return f.attr;
    const parent = f.parentKey && byKey.get(f.parentKey);
    if (parent) {
      const pa = resolve(parent, depth + 1);
      const own = f.attr.phase || f.attr.named;
      f.attr = { ...f.attr, phase: own ? f.attr.phase : pa.phase, plan: f.attr.plan || (own ? null : pa.plan), quick: f.attr.quick || pa.quick };
    }
    f.resolved = true;
    return f.attr;
  };
  // A phase the project does not know ("Python 3.11", "ADR 702"), or that the named workstream
  // does not have, is a false match, not a phase. `known`: a Set, or { all, forWs(ws) }.
  const K = known instanceof Set ? { all: known, forWs: () => null } : known;
  const valid = (p, ws) => {
    if (!p || !K) return p || null;
    const set = (ws && K.forWs(ws)) || K.all;
    return set.has(p) ? p : null;
  };
  const subs = files.filter((f) => f.kind === 'sub');
  subs.forEach((f) => resolveWs(f));
  for (const f of subs) {
    f.attr.named = Boolean(f.attr.phase);
    f.attr.phase = valid(f.attr.phase, f.attr.ws);
    if (f.attr.plan && !valid(f.attr.plan.split('-')[0], f.attr.ws)) f.attr.plan = null;
  }
  subs.forEach((f) => resolve(f));
  for (const f of files) if (f.kind === 'sub' && quickAlias[f.attr.quick]) f.attr.quick = quickAlias[f.attr.quick];

  // Flatten to attributed message records. A message.id seen in several files (history copied by
  // a resume or fork) is one message: the first copy keeps its attribution, and the most complete
  // usage seen wins, as the last streamed chunk does within a file.
  const byId = new Map();
  const records = [];
  for (const f of files) {
    const sub = f.kind === 'sub';
    for (const m of f.msgs) {
      const dup = byId.get(m.id);
      if (dup) {
        if (m.tokens > dup.tokens || (m.tokens === dup.tokens && m.cache_read > dup.cache_read)) { dup.tokens = m.tokens; dup.cache_read = m.cache_read; }
        continue;
      }
      const seg = m.seg.cmd && (segmented(f) || isMuskCmd(m.seg.cmd)) ? m.seg : null;
      const own = segOwner(f, m.seg);
      const ws = m.seg.ws || (sub ? f.attr.ws : null) || null;
      const musk = own && own.musk;
      const rec = {
        id: m.id,
        ts: m.ts,
        tokens: m.tokens,
        cache_read: m.cache_read,
        bucket: musk ? musk.bucket : (seg ? `orchestrator:${seg.cmd}` : (sub ? f.agentType : 'main')),
        run: musk ? musk.run : (seg ? `${f.key}#${seg.idx}` : f.key),
        agentType: sub ? f.agentType : null,
        phase: (sub && f.attr.phase) || valid(m.seg.phase, ws),
        ws,
        plan: sub ? f.attr.plan : null,
        quick: own && own.quick ? own.quick : (sub ? f.attr.quick : null),
        batch: own && own.batch ? own.batch : null,
      };
      byId.set(m.id, rec);
      records.push(rec);
    }
  }
  return { files, records };
}

module.exports = { ATTRIBUTION, projectSlug, transcriptDir, transcriptDirs, ancestorDirs, mentionsPath, attribute, commandSwitch, wsOf, parseFile, scan, isMuskCmd };
