// Converts a course text file (courses/<id>/course.txt) into course.json for the app.
// Usage: node tools/build-course.mjs courses/ar-he
import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[2];
if (!dir) { console.error('usage: node tools/build-course.mjs courses/<id>'); process.exit(1); }
const src = fs.readFileSync(path.join(dir, 'course.txt'), 'utf8').split('\n');

// the "ar" fields hold the target-language text (Arabic, Russian, Spanish...): the name stayed from the first course
const SCRIPTS = { ar: /[؀-ۿ]/, ru: /[Ѐ-ӿ]/ };
const LATIN = /[A-Za-zÀ-ÿ]/;
let AR = SCRIPTS.ar;
const course = { id: '', title: '', lang: '', ui: '', version: 1, categories: [], units: [], tenses: [], verbs: [], adjs: [], nouns: [] };
// Arabic defaults; other courses declare their own with @persons / @tense / @adjforms / @adjsubj
const AR_PERSONS = 8;
let nPersons = AR_PERSONS;
let adjForms = 3;
const overrides = new Map();
let unit = null, lesson = null, verb = null, adj = null, noun = null;
const errors = [];
const seen = new Map();
// conjugation drills: tenses a lesson can unlock ("X <tense>"), all but past derived from the bare (subjunctive) form
const TENSES = { present: 'הווה', want: 'רוצה ל... (بِدّي)', future: 'עתיד (رَح)', progressive: 'עכשיו (عَم)', past: 'עבר', pastcont: 'עבר מתמשך (كان + פועל)' };
const BIDD = [['بِدّي', 'בִּדִּי'], ['بِدَّك', 'בִּדַּכּ'], ['بِدِّك', 'בִּדֶּכּ'], ['بِدُّه', 'בִּדּוֹ'], ['بِدّها', 'בִּדְּהַא'], ['بِدّنا', 'בִּדְּנַא'], ['بِدّكُم', 'בִּדְּכֹּם'], ['بِدّهُم', 'בִּדְּהֹם']];
// كان + bare form = past continuous / past habit (كُنت أكتُب)
const KAN = [['كُنت', 'כֻּנְת'], ['كُنت', 'כֻּנְת'], ['كُنتي', 'כֻּנְתִי'], ['كان', 'כַּאן'], ['كانَت', 'כַּאנַת'], ['كُنّا', 'כֻּנַּא'], ['كُنتو', 'כֻּנְתוּ'], ['كانو', 'כַּאנוּ']];
function present([ar, tr], person) {
  if (person === 0) return [ar.replace(/^آ/, 'با').replace(/^أ([َُِ]?)/, (m, v) => 'ب' + (v || 'َ')), tr.replace(/^א([ַֻ])/, 'ב$1ּ')];
  if (/^ي/.test(ar)) return ['بي' + ar.slice(1).replace(/^ِ/, ''), /^י[ְִ]/.test(tr) ? 'בִּי' + tr.slice(2) : 'בְּ' + tr];
  return tr[1] === 'ְ' ? ['بِ' + ar, 'בִּ' + tr] : ['بْ' + ar, 'בְּ' + tr];
}
function deriveTenses(v) {
  const s = v.forms.subj;
  if (!s) return;
  v.forms.present = s.map(present);
  v.forms.future = s.map(([ar, tr]) => ['رَح ' + ar, 'רַח ' + tr]);
  v.forms.progressive = s.map(([ar, tr]) => ['عَم ' + ar, 'עַם ' + tr]);
  v.forms.want = s.map(([ar, tr], i) => [BIDD[i][0] + ' ' + ar, BIDD[i][1] + ' ' + tr]);
  if (v.id !== 'kwn') v.forms.pastcont = s.map(([ar, tr], i) => [KAN[i][0] + ' ' + ar, KAN[i][1] + ' ' + tr]);
  delete v.forms.subj;
}
const split = (s) => s.split('|').map((x) => x.trim());

src.forEach((raw, i) => {
  const line = raw.trim();
  const at = `line ${i + 1}`;
  if (!line) return;
  if (line.startsWith('@course')) {
    const [id, title, lang, ui, version] = split(line.slice(7));
    Object.assign(course, { id, title, lang, ui, version: Number(version) || 1 });
    AR = SCRIPTS[lang] || LATIN;
  } else if (line.startsWith('@persons')) {
    // @persons אני ~ я | אתה ~ ты | ...   (Hebrew label ~ target pronoun)
    course.persons = split(line.slice(8)).map((c) => c.split('~').map((x) => x.trim()));
    if (course.persons.some((c) => c.length !== 2)) errors.push(`${at}: @persons cells are "Hebrew ~ pronoun"`);
    nPersons = course.persons.length;
  } else if (line.startsWith('@tense')) {
    const [id, title] = split(line.slice(6));
    TENSES[id] = title;
  } else if (line.startsWith('@drilltenses')) {
    // only these tenses are offered in the conjugation and writing drills
    course.drillTenses = split(line.slice(12));
  } else if (line.startsWith('@adjforms')) {
    course.adjForms = split(line.slice(9));
    adjForms = course.adjForms.length;
  } else if (line.startsWith('@adjsubj')) {
    // which adjective form goes with each person ("-" = skip that person in the drill)
    course.adjSubj = split(line.slice(8)).map((x) => (x === '-' ? null : Number(x)));
  } else if (line.startsWith('@category')) {
    const [id, icon, title] = split(line.slice(9));
    course.categories.push({ id, icon, title });
  } else if (line.startsWith('@verb')) {
    // @verb id | Hebrew infinitive [| target-language infinitive, when it can't be derived]
    const [id, he, lemma] = split(line.slice(5));
    verb = { id, he, forms: {} };
    if (lemma) verb.lemma = lemma;
    course.verbs.push(verb);
  } else if (line.startsWith('@adj')) {
    const [id, he] = split(line.slice(4));
    adj = { id, he, forms: [] };
    course.adjs.push(adj);
  } else if (line.startsWith('@noun')) {
    // @noun id | Hebrew singular | Hebrew plural, then VN singular ~ tr | plural ~ tr
    const [id, he, hePl] = split(line.slice(5));
    if (!he || !hePl) errors.push(`${at}: @noun needs "id | Hebrew singular | Hebrew plural"`);
    noun = { id, he, hePl, forms: [] };
    course.nouns.push(noun);
  } else if (line.startsWith('VN ')) {
    const cells = split(line.slice(3)).map((c) => c.split('~').map((x) => x.trim()));
    if (!noun || cells.length !== 2 || cells.some((c) => c.length !== 2 || !AR.test(c[0]) || AR.test(c[1]))) errors.push(`${at}: noun row needs 2 "form ~ tr" cells (singular | plural)`);
    else noun.forms = cells;
  } else if (line.startsWith('VA ')) {
    const cells = split(line.slice(3)).map((c) => c.split('~').map((x) => x.trim()));
    if (cells.length !== adjForms || cells.some((c) => c.length !== 2 || !AR.test(c[0]) || AR.test(c[1]))) errors.push(`${at}: adjective row needs ${adjForms} "ar ~ tr" cells`);
    adj.forms = cells;
  } else if (/^V[SP] /.test(line)) {
    const cells = split(line.slice(3)).map((c) => c.split('~').map((x) => x.trim()));
    if (cells.length !== AR_PERSONS || cells.some((c) => c.length !== 2 || !AR.test(c[0]) || AR.test(c[1]))) errors.push(`${at}: verb row needs 8 "ar ~ tr" cells`);
    verb.forms[line[1] === 'S' ? 'subj' : 'past'] = cells;
  } else if (line.startsWith('V ')) {
    // V <tense> | form ~ tr | ...  (one cell per person, for courses with @tense)
    const [tid, ...rest] = split(line.slice(2));
    const cells = rest.map((c) => c.split('~').map((x) => x.trim()));
    if (!TENSES[tid]) errors.push(`${at}: unknown tense "${tid}"`);
    if (cells.length !== nPersons || cells.some((c) => c.length !== 2 || !AR.test(c[0]) || AR.test(c[1]))) errors.push(`${at}: verb row needs ${nPersons} "form ~ tr" cells`);
    verb.forms[tid] = cells;
  } else if (line.startsWith('X ')) {
    const id = line.slice(2).trim();
    if (!TENSES[id]) errors.push(`${at}: unknown tense "${id}"`);
    else course.tenses.push({ id, title: TENSES[id], lesson: lesson.id });
  } else if (line.startsWith('= ')) {
    lesson.cat = line.slice(2).trim();
  } else if (line.startsWith('C ')) {
    const m = line.slice(2).match(/^(\w+):\s*(.*)$/);
    for (const k of m[2].split(',').map((x) => x.trim()).filter(Boolean)) overrides.set(k, { cat: m[1], at });
  } else if (line.startsWith('## ')) {
    const [id, type, title] = split(line.slice(3));
    lesson = { id, type, title, intro: [], table: [], letters: [], items: [], lines: [] };
    unit.lessons.push(lesson);
  } else if (/^# u\d+\s*\|/.test(line)) {
    const [id, title, desc] = split(line.slice(2));
    unit = { id, title, desc: desc || '', lessons: [] };
    course.units.push(unit);
  } else if (line.startsWith('#')) {
    // comment
  } else if (line.startsWith('> ')) {
    lesson.intro.push(line.slice(2));
  } else if (line.startsWith('T ')) {
    lesson.table.push(split(line.slice(2)));
  } else if (line.startsWith('L ')) {
    const [ch, name, sound, exAr, exTr, exHe] = split(line.slice(2));
    lesson.letters.push({ id: 'L:' + ch, ch, name, sound, ex: { ar: exAr, tr: exTr, he: exHe } });
  } else if (line.startsWith('D ')) {
    const [who, ar, tr, he] = split(line.slice(2));
    const id = `${lesson.id}:${lesson.lines.length + 1}`;
    if (!AR.test(ar) || AR.test(tr) || AR.test(he)) errors.push(`${at}: bad dialogue columns`);
    lesson.lines.push({ id, who, ar, tr, he });
  } else {
    const m = line.match(/^([^:|]+):\s*(.*)$/);
    if (!m) { errors.push(`${at}: unparsed: ${line}`); return; }
    const [ar, tr, he, note] = split(m[2]);
    let id = m[1].trim();
    if (!ar || !tr || !he) errors.push(`${at}: missing column`);
    if (!AR.test(ar)) errors.push(`${at}: no target-language text: ${ar}`);
    if (AR.test(tr) || AR.test(he)) errors.push(`${at}: target-language text inside tr/he: ${tr} / ${he}`);
    if (seen.has(id) && seen.get(id) !== ar) errors.push(`${at}: id "${id}" reused for different text`);
    seen.set(id, ar);
    const item = { id, ar, tr, he };
    if (note) item.note = note;
    lesson.items.push(item);
  }
});

course.verbs.forEach(deriveTenses);

// ---- writing drill: dictionary form of each verb, and the Hebrew forms from courses/hebrew.txt ----
const HE_PERSONS = 8; // אני, אתה, את, הוא, היא, אנחנו, אתם, הם
const heVerbs = new Map(), heAdjs = new Map(), heAlias = new Map();
const heFile = path.join(dir, '..', 'hebrew.txt');
fs.readFileSync(heFile, 'utf8').split('\n').forEach((raw, i) => {
  const line = raw.trim();
  const at = `hebrew.txt line ${i + 1}`;
  if (!line || line.startsWith('#')) return;
  const cells = split(line.replace(/^(V!|V|A|=)\s+/, ''));
  const list = (c) => (c === '-' ? null : c.split(',').map((x) => x.trim()));
  if (line.startsWith('= ')) heAlias.set(cells[0], cells[1]);
  else if (line.startsWith('A ')) {
    const f = list(cells[1]);
    if (!f || f.length !== 4) errors.push(`${at}: adjective needs 4 forms`);
    heAdjs.set(cells[0], f);
  } else if (/^V!? /.test(line)) {
    const own = line.startsWith('V!');
    const [pres, past, fut] = cells.slice(1).map(list);
    if (pres && pres.length !== (own ? HE_PERSONS : 3)) errors.push(`${at}: present needs ${own ? HE_PERSONS : 3} forms`);
    if (past?.length !== HE_PERSONS || fut?.length !== HE_PERSONS) errors.push(`${at}: past and future need ${HE_PERSONS} forms`);
    heVerbs.set(cells[0], { inf: cells[0].replace(/\s*\(.*$/, ''), present: pres, past, future: fut, ...(own ? { own: true } : {}) });
  } else errors.push(`${at}: unparsed: ${line}`);
});
const heLookup = (map, label) => map.get(label) || map.get(heAlias.get(label));
for (const v of course.verbs) {
  if (!v.lemma) {
    if (course.lang === 'ar') v.lemma = (v.forms.past || v.forms.present)[3][0]; // Arabic dictionaries list verbs by "he did"
    else {
      const w = (v.forms.future?.[0]?.[0] || '').split(/\s+/);
      if (course.lang === 'ru' && w.length === 2 && w[0].startsWith('бу́ду')) v.lemma = w[1];
      else if (course.lang !== 'ru' && w.length > 1) v.lemma = w[w.length - 1];
    }
  }
  if (!v.lemma) errors.push(`verb ${v.id}: can't derive the infinitive, add it as "@verb id | he | infinitive"`);
  const h = heLookup(heVerbs, v.he);
  if (!h) errors.push(`verb ${v.id}: no Hebrew forms for "${v.he}" in courses/hebrew.txt`);
  else v.heb = h;
}
for (const a of course.adjs) {
  const h = heLookup(heAdjs, a.he);
  if (!h) errors.push(`adjective ${a.id}: no Hebrew forms for "${a.he}" in courses/hebrew.txt`);
  else a.heb = h;
}
for (const n of course.nouns) if (!n.forms.length) errors.push(`noun ${n.id}: missing VN row`);
if (course.persons && course.adjSubj && course.adjSubj.length !== course.persons.length) errors.push('@adjsubj needs one entry per person');
for (const t of course.drillTenses || []) if (!TENSES[t]) errors.push(`@drilltenses: unknown tense "${t}"`);
for (const t of course.tenses) if (!course.verbs.some((v) => v.forms[t.id])) errors.push(`tense "${t.id}" has no verb forms`);
const catIds = new Set(course.categories.map((c) => c.id));
for (const [k, o] of overrides) {
  if (!seen.has(k)) errors.push(`${o.at}: category override for unknown key "${k}"`);
  if (!catIds.has(o.cat)) errors.push(`${o.at}: unknown category "${o.cat}"`);
}
for (const u of course.units) for (const l of u.lessons) {
  if (catIds.size && !catIds.has(l.cat)) errors.push(`lesson ${l.id}: missing or unknown category "${l.cat}"`);
  for (const it of l.items) it.cat = overrides.get(it.id)?.cat || l.cat;
}
for (const u of course.units) for (const l of u.lessons) {
  for (const k of ['intro', 'table', 'letters', 'items', 'lines']) if (!l[k].length) delete l[k];
}
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
fs.writeFileSync(path.join(dir, 'course.json'), JSON.stringify(course));
const lessons = course.units.flatMap((u) => u.lessons);
const count = lessons.reduce((n, l) => n + (l.items?.length || 0) + (l.letters?.length || 0) + (l.lines?.length || 0), 0);
console.log(`${course.id} v${course.version}: ${course.units.length} units, ${lessons.length} lessons, ${count} entries, ${course.verbs.length} verbs, ${course.adjs.length} adjectives, ${course.nouns.length} nouns, tenses: ${course.tenses.map((t) => t.id).join(' ')}`);
