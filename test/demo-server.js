// Runs ALAQSYBA with a mock AI so the interface can be clicked through without any keys. Not for real use.
// Run: node test/demo-server.js  (data goes to a temporary folder and is thrown away)
process.env.LUMEN_TEST = '1';
const os = require('os'); const fs = require('fs'); const path = require('path');
process.env.LUMEN_DATA = process.env.LUMEN_DATA || fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-demo-'));
const lesson = {
  title: 'Simple linear regression', grounding: 'Built from your notes [S1].',
  intuition: ['Regression draws the straight line that passes as close as possible to all the points [S1].', 'Close means the squared vertical distances (residuals) are as small as possible.'],
  analogy: 'Like stretching a rubber band through a cloud of nails so it is pulled equally by all of them.',
  why: ['It is the starting point of almost every model in econometrics.'],
  steps: [{ title: 'Plot the data', text: 'Look at $y$ against $x$.' }, { title: 'Choose the line', text: 'Minimise $\\sum e_i^2$.' }],
  formulas: [{ name: 'Slope', latex: '\\hat\\beta_1 = \\frac{\\sum (x_i-\\bar x)(y_i-\\bar y)}{\\sum (x_i-\\bar x)^2}', meaning: 'How much $y$ changes when $x$ grows by one.', vars: [{ sym: '\\bar x', meaning: 'mean of x' }], from_sources: true, cite: 'S1', calc: { expr: 'sxy / sxx', inputs: [{ name: 'sxy', label: 'sum of cross products', value: 12 }, { name: 'sxx', label: 'sum of squares of x', value: 6 }] } }],
  visual: { kind: 'function', title: 'Lines with different slopes', expr: 'b0 + b1*x', params: [{ name: 'b1', min: -3, max: 3, value: 1 }, { name: 'b0', min: -5, max: 5, value: 0 }], x: [-5, 5], caption: 'Move the sliders.' },
  examples: [{ title: 'By hand', problem: 'Points (1,2), (2,3), (3,5). Find the slope.', steps: ['$\\bar x = 2$, $\\bar y = 10/3$', '$\\sum(x-\\bar x)(y-\\bar y) = 3$, $\\sum (x-\\bar x)^2 = 2$', '$\\hat\\beta_1 = 1.5$'], answer: '$1.5$' }],
  mistakes: [{ mistake: 'Treating correlation as causation', fix: 'A slope only shows association unless the design rules out other causes.' }],
  academic: ['Under the Gauss–Markov assumptions OLS is the best linear unbiased estimator.'],
  check: [{ q: 'What does OLS minimise?', options: ['The sum of squared residuals', 'The sum of residuals', 'The number of outliers'], answer: 0, why: 'Squares stop positive and negative errors cancelling.' }, { q: 'If the slope is 2, y grows by…', options: ['2 when x grows by 1', '1 when x grows by 2', 'nothing'], answer: 0 }]
};
global.__lumenMock = async (req) => {
  const t = (req.system || '') + req.messages.map((m) => m.text).join(' ');
  if (/curriculum designer/.test(t)) return JSON.stringify({ title: 'Regression from zero', subject: 'Econometrics', overview: 'A short course built from your notes (demo with a mock AI).', objectives: ['Fit and read a regression line'], prerequisites: [{ title: 'Means and sums', why: 'Every formula uses them' }], modules: [{ title: 'Foundations', lessons: [{ title: 'Simple linear regression', goal: 'Fit a line by least squares', kind: 'core', from_sources: true, where: 'notes.md', keywords: ['OLS', 'residuals'], concepts: ['OLS'], prerequisites: [] }, { title: 'Inference on the slope', goal: 'Test whether the slope is zero', kind: 'core', keywords: ['t statistic'], prerequisites: ['Simple linear regression'] }] }], glossary: [{ term: 'Residual', def: 'Observed minus fitted value.' }] });
  if (/Write one lesson/.test(t)) return JSON.stringify(lesson);
  if (/practice questions|exam questions|quiz/i.test(t)) return JSON.stringify({ questions: [{ type: 'numeric', q: 'Slope through (0,0) and (2,4)?', answer: '2', solution: ['rise/run = 4/2'], concept: 'slope', lesson: 'l1' }, { type: 'mcq', q: 'Residual means…', options: ['observed − fitted', 'fitted − mean'], answer: 0, concept: 'residual' }, { type: 'tf', q: 'OLS minimises squared residuals.', answer: true }] });
  if (/Plan an educational video/.test(t)) return JSON.stringify({ title: 'What is a residual?', objective: 'See residuals as vertical gaps.', outline: ['idea'], scenes: [{ title: 'Opening', narration: 'Every point sits a little above or below the line.', seconds: 6, layout: 'title', heading: 'What is a residual?' }, { title: 'Formula', narration: 'The residual is the observed value minus the fitted value.', seconds: 6, layout: 'formula', heading: 'Definition', latex: 'e_i = y_i - \\hat y_i' }] });
  if (/flashcard/i.test(t)) return JSON.stringify({ cards: [{ front: 'What is a residual?', back: '$e_i = y_i - \\hat y_i$' }] });
  if (/ALAQSYBA's tutor|tutor/.test(t)) return 'OLS chooses the line that minimises the squared residuals [S1]. (demo answer from the mock AI)';
  return 'Demo answer from the mock AI.';
};
const { app, jobs } = require('../server/index.js');
jobs.start();
const port = +process.env.PORT || 3100;
app.listen(port, '127.0.0.1', () => console.log(`ALAQSYBA demo (mock AI) on http://127.0.0.1:${port}  data: ${process.env.LUMEN_DATA}`));
