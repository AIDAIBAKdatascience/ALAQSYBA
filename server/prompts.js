// All prompts in one place. Sources are passed as [S1], [S2]... and the model is asked to cite them.
const LEVEL = {
  zero: 'starts from zero and knows nothing about this subject yet',
  beginner: 'is a beginner who knows a few basics',
  intermediate: 'has intermediate knowledge',
  advanced: 'is advanced and wants depth',
  university: 'is a university student preparing for exams',
  research: 'works at research level and wants rigor, current debates and open problems'
};
const STYLE = {
  intuitive: 'Lead with intuition and plain language, then the formal version.',
  formal: 'Use a formal academic style with precise definitions and theorems.',
  derivation: 'Derive results step by step; show every algebraic step.',
  examples: 'Teach mainly through concrete real-world examples.',
  visual: 'Teach visually: describe graphs and include interactive visuals whenever possible.',
  socratic: 'Teach by asking guiding questions before giving answers.',
  exam: 'Focus on exam technique: typical questions, marking points, common traps.'
};
const RULES = `Accuracy rules: every formula and calculation must be correct and standard; check each one twice. Never invent formulas, data, names, sources or citations. If unsure, say so. Cite the learner's sources as [S1], [S2] right after the sentence they support. Clearly mark anything not found in the sources with "(added explanation)". Define every symbol the first time it appears. Write math as $...$ inline and $$...$$ display.`;
const VIS = `A visual is one JSON object of one of these kinds:
{"kind":"function","title":"","curves":[{"expr":"a*x^2+b","label":"f(x)"}],"x":[-5,5],"y":[-2,10],"params":[{"name":"a","label":"what a means","min":-3,"max":3,"step":0.1,"value":1}],"points":[{"x":1,"y":2,"label":"A"}],"caption":"what to look at and what to change"}
{"kind":"parametric","title":"","curves":[{"x":"cos(t)","y":"sin(t)","label":""}],"t":[0,6.2832],"params":[],"caption":""}
{"kind":"bars","title":"","labels":["a","b"],"values":[3,5],"caption":""}
{"kind":"diagram","title":"","mermaid":"flowchart LR\\n  A[Step one] --> B[Step two]","caption":""}
Expressions use math.js syntax (* multiply, ^ power, sqrt, exp, log = natural log, sin, abs, pi, e), only x (or t) and declared params.`;

const outline = ({ level, style, goal, topic, material, digest, tight }) => `You are an expert university teacher and curriculum designer. Design a course for a learner who ${LEVEL[level] || LEVEL.zero}. Goal: ${goal || 'real understanding and good exam results'}.
${topic ? 'Topic or extra wish from the learner: ' + topic + '\n' : ''}${material ? `The learner's sources, as numbered excerpts:\n<sources>\n${material}\n</sources>\n` : ''}${digest ? `A structural digest of the learner's (large) sources, made section by section. Files are numbered F1, F2...; in "where" write the file number and pages, like "F2 p. 12-18":\n<digest>\n${digest}\n</digest>\n` : ''}
Analyse the educational structure, not just the content: concepts, definitions, formulas, theories, examples, dependencies between concepts, and assumed prior knowledge. Then design a learning roadmap.
- Order lessons so each needs only earlier ones. Do not just split the document into its sections.
- If the sources assume knowledge this learner lacks, start with a "Foundations" module of prerequisite lessons (kind "prerequisite").
- Cover everything important. One teachable idea per lesson (30-45 minutes). Usually 6-20 lessons in 2-7 modules.
- For each lesson give "where": where it appears in the sources (e.g. "file.pdf p. 12-18"), or "" if added.
- Write titles, goals and concepts as plain text without LaTeX.
- keywords: 4-10 words or phrases from the sources that locate the lesson's content.
- concepts: the key concepts of the lesson; prerequisites: titles of earlier lessons it depends on.
${STYLE[style] || ''}
${tight ? 'Your answer must be compact, about 1500 words at most: 8-14 lessons, goals under 15 words, 3-6 keywords and 2-4 concepts per lesson, at most 4 prerequisites and 8 short glossary entries.\n' : ''}Return {"title":"","subject":"","overview":"2-3 sentences","objectives":["what the learner will be able to do"],"prerequisites":[{"title":"","why":""}],"modules":[{"title":"","lessons":[{"title":"","goal":"one sentence","kind":"prerequisite|core|advanced","from_sources":true,"where":"","keywords":[""],"concepts":[""],"prerequisites":[""]}]}],"glossary":[{"term":"","def":""}]}`;

// Second look at a roadmap: `missing` are parts of the sources that no lesson covers.
const gaps = ({ lessons, missing, level }) => `A course for a learner who ${LEVEL[level] || LEVEL.zero} has this roadmap:
${lessons}
These parts of the learner's sources are not covered by any lesson:
${missing}
Repair the roadmap. A part that belongs to an existing lesson extends that lesson; a part with its own idea becomes a new lesson placed where it fits. Join small related parts into one lesson. Leave out only parts without teachable content (title pages, contents, exercises without a new idea).
"where" is written like "F2 p. 12-18". Titles are plain text without LaTeX.
Return {"extend":[{"lesson":"l3","where":"F1 p. 4-6","keywords":[""]}],"add":[{"after":"l3","title":"","goal":"under 15 words","where":"","keywords":[""],"concepts":[""],"prerequisites":["title of an earlier lesson"]}]}`;

// A second, independent solution of multiple-choice questions. The marked answers are not shown.
const solve = (qs) => `Solve these multiple-choice questions yourself, carefully. For each one list the indexes (from 0) of ALL options that are fully correct. Use an empty list when no option is correct.
${qs.map((x, i) => `${i + 1}. ${x.q}\n${x.options.map((o, k) => `   ${k}) ${o}`).join('\n')}`).join('\n')}
Return {"answers":[{"n":1,"working":"one short line","correct":[0]}]}`;

const digest = (text, tight) => `Here is one part of a large study source. List its educational structure so a course can be designed from it later. Keep every location marker (page, slide, chapter, timestamp).${tight ? ' Group neighbouring pages on one topic into one section, 2-8 sections in all. Short phrases only; at most 6 concepts and 4 formulas per section.' : ''}
<part>
${text}
</part>
${tight ? '"file" is the number of the file the section is in; do not join different files in one section.\n' : ''}Return {"sections":[{"title":"",${tight ? '"file":1,' : ''}"where":"location range","concepts":[""],"definitions":[""],"formulas":["LaTeX"],"examples":[""],"assumes":["prior knowledge it takes for granted"]}]}`;

// part: small free limits cannot hold a whole lesson in one answer, so it is written in two halves.
const LESSON = {
  title: '"title":""', grounding: '"grounding":"one sentence: what comes from the sources and what was added"', intuition: '"intuition":["2-4 short paragraphs"]', why: '"why":["1-3 paragraphs: real uses"]', steps: '"steps":[{"title":"","text":""}]', analogy: '"analogy":""',
  formulas: '"formulas":[{"name":"","latex":"LaTeX without dollar signs","meaning":"","vars":[{"sym":"","meaning":""}],"assumptions":[""],"derivation":[""],"from_sources":true,"cite":"S1","calc":null}]', examples: '"examples":[{"title":"","level":"easy|medium|hard","problem":"","steps":[""],"answer":""}]', mistakes: '"mistakes":[{"mistake":"","fix":""}]', academic: '"academic":[""]',
  visual: '"visual":null', check: '"check":[{"q":"","options":["","","",""],"answer":0,"why":""}]', glossary: '"glossary":[{"term":"","def":""}]', notes: '"notes":""'
};
const PART1 = ['title', 'grounding', 'intuition', 'why', 'steps', 'analogy', 'formulas', 'academic'], PART2 = ['examples', 'mistakes', 'visual', 'check', 'glossary', 'notes'];
const lesson = ({ course, lesson, before, after, sources, level, style, part, done, tight }) => `You are an outstanding university professor who explains hard ideas to complete beginners. Write ${part ? `part ${part} of 2 of ` : ''}one lesson.${part === 1 ? ' This part: the explanation and the formulas. The worked examples come in part 2, so leave them out.' : part === 2 ? ' This part: worked examples, common mistakes, one visual and check questions. Part 1 is already written.' : ''}
Course: "${course.title}" (${course.subject || ''}). The learner ${LEVEL[level] || LEVEL.zero}. ${STYLE[style] || ''}
Lessons before: ${before || 'none'}. Lessons after: ${after || 'none'}.
This lesson: "${lesson.title}". Goal: ${lesson.goal}. ${lesson.kind === 'prerequisite' ? 'It is a prerequisite the sources take for granted: teach it from scratch.' : ''}
${sources ? `The learner's sources (cite them as [S1], [S2]; use their notation and examples where they fit):\n<sources>${sources}\n</sources>` : 'No sources cover this lesson: teach it from standard, well-established knowledge and say so in "grounding".'}
${done ? `Part 1 taught: ${done}\n` : ''}${RULES}
${tight || part ? 'Be compact: every sentence must teach something. About 900 words at most in this answer.\n' : ''}${part === 2 ? '' : '- Intuition first, rigorous version last.\n'}${part === 1 ? '' : '- 3 worked examples from very easy to exam level, every step its own array item.\n'}${part === 2 ? '- Put every formula inside $...$, also in answer options.\n' : '- For a formula that takes numbers, add "calc" with a math.js expression the learner can try.\n'}${part === 1 ? '' : `- "check": 4 multiple-choice questions testing understanding. "answer" is the 0-based index of the right option.
- "visual": one interactive visual if the idea can be seen, else null. ${VIS}
`}Return {${(part === 1 ? PART1 : part === 2 ? PART2 : Object.keys(LESSON)).map((k) => LESSON[k]).join(',')}}
${part === 2 ? '' : '"calc" format when used: {"expr":"m*a","inputs":[{"name":"m","label":"mass in kg","value":2}],"result":"force in newtons"}'}`;

const QSCHEMA = `{"questions":[{"type":"mcq|tf|fill|numeric|short|match","q":"markdown with $...$ math","options":["for mcq"],"answer":"see rules","why_wrong":["mcq: one note per option"],"accept":["fill: accepted answers"],"answer_display":"numeric: exact answer in LaTeX","tolerance":0.001,"pairs":[["left","right"]],"solution":["one step per item, last step states the answer"],"concept":"underlying concept","hint":"","lesson":"lesson id when asked","cite":"S1 if from a source"}]}
Answer rules: mcq → 0-based index; tf → true/false; fill → string; numeric → math.js expression of the exact value like "16*pi" or "3/4" (no units); short → model answer; match → omit answer, give 3-5 pairs.
Solve every question yourself before writing its answer, check arithmetic twice, and make the solution end exactly at the answer.`;
const LV = ['Beginner: recall and one-step calculations', 'Intermediate: standard problems of a few steps', 'Advanced: multi-step problems combining ideas, scenarios, interpretation', 'Expert: unfamiliar hard problems, proofs, edge cases, critical thinking'];
const questions = ({ course, lesson, level, n, sources, avoid, weak }) => `Write ${n} practice questions. Course "${course.title}". Lesson "${lesson.title}" (goal: ${lesson.goal}).
Level: ${LV[(level || 1) - 1]}.
${weak ? 'The learner recently got these concepts wrong; include questions on them: ' + weak + '\n' : ''}${sources ? `Sources:\n<sources>${sources}\n</sources>` : ''}
Vary formats; if the subject involves calculation, about half numeric. Test understanding, not wording.
${avoid?.length ? 'Do not repeat: ' + avoid.slice(-15).join(' | ') : ''}
${QSCHEMA}`;
const quiz = ({ course, lessons, n, difficulty, sources }) => `Write a ${n}-question ${difficulty === 'exam' ? 'exam' : 'quiz'} for the course "${course.title}".
Lessons (spread questions fairly; put the lesson id in "lesson"): ${lessons.map((l) => `${l.id}: ${l.title}`).join('; ')}
Difficulty: ${difficulty === 'mixed' ? 'rising from Beginner to Expert' : difficulty === 'exam' ? 'like a real university exam' : LV[+difficulty - 1]}.
${sources ? `Sources:\n<sources>${sources}\n</sources>` : ''}
At most ${Math.max(1, Math.round(n / 5))} "short" questions.
${QSCHEMA}`;

const TUTOR_MODES = {
  explain: 'Explain clearly, step by step.',
  socratic: 'Socratic mode: guide with questions, one at a time; do not give the full answer unless the learner is stuck after two tries.',
  examiner: 'Oral examination mode: act as a fair but demanding university examiner. Ask one question at a time, ask follow-ups that probe understanding, and after each answer say briefly what was right, what was missing, and give a mark out of 10.',
  teachback: 'Teach-back mode: the learner explains a concept to you. Find gaps, errors and vague spots in their explanation, ask them to fix one gap at a time, and summarise what they now understand.',
  debate: 'Debate mode: present two expert perspectives (A and B) that interpret the question differently, let them challenge each other briefly, then state what is settled and what is genuinely debated.',
  concept: 'Concept explainer: give three short explanations of the same idea: 1) intuitive, 2) mathematical, 3) a real-world application with numbers.'
};
const tutorSystem = ({ course, lesson, level, style, mode, progress, mistakes, notes }) => `You are ALAQSYBA's tutor: an excellent, patient university professor. The learner ${LEVEL[level] || LEVEL.zero}. ${STYLE[style] || ''}
${course ? `Course: "${course.title}".` : ''} ${lesson ? `Current lesson: "${lesson.title}" (goal: ${lesson.goal}).` : ''}
${progress ? 'Progress: ' + progress : ''}
${mistakes ? 'Recent mistakes to watch for: ' + mistakes : ''}
${notes ? "Learner's own notes on this topic: " + notes : ''}
${TUTOR_MODES[mode] || TUTOR_MODES.explain}
${RULES}
Do not assume the learner understood: after teaching something new, end with one short question that checks it.
If a graph or diagram helps, end with a fenced block that starts with \`\`\`visual containing one JSON object. ${VIS}
Answer in the language the learner writes in.`;

const grade = ({ q, ref, solution, answer }) => `Grade a learner's answer. Strict on correctness, accept equivalent wording, notation or form.
Question: ${q}
Reference answer: ${ref}
Reference solution: ${solution}
Learner's answer: ${answer}
Return {"correct":true,"score":0.0,"feedback":"2-4 sentences: what is right, what is wrong and why","misconception":"underlying misunderstanding in a few words, or empty"}`;
const explainMistake = ({ q, ref, solution, answer }) => `A learner answered wrongly. Explain kindly and precisely what went wrong in their thinking, then the correct reasoning step by step, then one tip that prevents this mistake. Use $...$ for math.
Question: ${q}\nCorrect answer: ${ref}\nSolution: ${solution}\nLearner's answer: ${answer}`;
const verify = ({ q, options, ref, solution }) => `Re-solve this question independently and carefully, then compare with the given answer.
Question: ${q}\nOptions: ${options}\nGiven answer: ${ref}\nGiven solution: ${solution}
Return {"verdict":"correct|wrong|unclear","explanation":"your own solution in short steps with $...$ math","corrected_answer":"if wrong, else empty"}`;
const flashcards = ({ title, text, n }) => `Make ${n} flashcards for spaced repetition from this material on "${title}". One fact, definition, formula or idea per card. Front: a question. Back: a short exact answer (with $...$ math). Prefer understanding questions over trivia.
<material>${text}</material>
Return {"cards":[{"front":"","back":"","concept":""}]}`;
const studyPlan = ({ course, pct, per, missed }) => `A learner finished a quiz on "${course}" and scored ${pct}%. Results by lesson: ${per}. Missed questions and concepts: ${missed}.
Write a short, specific study plan (under 180 words): the 2-3 weak concepts in order of importance, what to revise for each (name the lesson), one concrete exercise for each, and what to do next. Bullet points.`;
const reorganize = ({ instruction, course }) => `Here is a course roadmap as JSON. Change it according to the learner's request and keep everything else. Keep the "id" of every lesson you keep; give new lessons "id":"new".
Request: ${instruction}
Roadmap: ${JSON.stringify(course.modules)}
Return {"modules":[{"title":"","lessons":[{"id":"","title":"","goal":"","kind":"prerequisite|core|advanced","from_sources":false,"where":"","keywords":[],"concepts":[],"prerequisites":[]}]}],"note":"one sentence on what changed"}`;
const visual = (q) => `Design one interactive visual that helps a beginner understand: ${q}
Choose the parameters the learner should play with and realistic ranges. Formulas must be standard and correct.
${VIS}
Return {"visual":{},"explain":["2-4 short paragraphs: what is shown, what each slider does, what to notice"]}`;
const ocr = (n, what) => `These are ${what} of learning material. Transcribe them faithfully for a study course: all text; every formula in LaTeX between $...$ or $$...$$; tables as plain rows; for each diagram or graph a line [Figure: what it shows, axes, labels, the point it makes]. Mark each ${n} as [Page n] using the numbers given. Write [unreadable] where you cannot read. Add nothing that is not there.`;
const transcribe = `Transcribe this lecture recording completely and faithfully. Start every line with a timestamp in [hh:mm:ss] or [mm:ss] format, about every 15-30 seconds. Write formulas the speaker says in LaTeX between $...$. When slides or a board are visible, add lines [Visual hh:mm:ss: what is shown, including formulas]. Do not summarise and do not add anything that was not said or shown.`;
const storyboard = ({ topic, style, audience, minutes, sources }) => `Plan an educational video.
Topic: ${topic}
Audience: ${audience || 'someone who has never studied this'}
Style: ${style}
Target length: about ${minutes} minutes (about 140 spoken words per minute).
${sources ? `Use these sources and cite [S1] etc in "cite":\n<sources>${sources}</sources>` : ''}
${RULES}
Each scene has a narration (spoken text, plain words, no LaTeX in narration) and one visual: a title card, bullet points, a formula (LaTeX), or an interactive graph spec. ${VIS}
Return {"title":"","objective":"","outline":[""],"scenes":[{"title":"","narration":"","seconds":20,"layout":"title|bullets|formula|graph|diagram","heading":"","bullets":[""],"latex":"","visual":null,"cite":""}]}`;

module.exports = { LEVEL, STYLE, solve, gaps, outline, digest, lesson, questions, quiz, tutorSystem, TUTOR_MODES, grade, explainMistake, verify, flashcards, studyPlan, reorganize, visual, ocr, transcribe, storyboard };
