/* Local, ephemeral practice only. No storage, requests, or analytics events. */
(() => {
  'use strict';
  const questions = [...document.querySelectorAll('.takken-question')];
  if (!questions.length) return;
  const progress = document.querySelector('#quiz-progress');
  const reset = document.querySelector('#quiz-reset');
  const answers = new Map();
  const update = () => {
    let correct = 0;
    questions.forEach(q => { if (answers.get(q.dataset.question) === q.dataset.correct) correct++; });
    progress.textContent = `回答 ${answers.size} / ${questions.length}問 ・ 正解 ${correct}問`;
  };
  questions.forEach(question => {
    const controls = question.querySelector('.quiz-controls');
    const result = question.querySelector('.quiz-result');
    const explanation = question.querySelector('.quiz-explanation');
    const buttons = [...controls.querySelectorAll('button[data-answer]')];
    controls.hidden = false;
    buttons.forEach(button => button.addEventListener('click', () => {
      const value = button.dataset.answer;
      answers.set(question.dataset.question, value);
      buttons.forEach(other => other.setAttribute('aria-pressed', String(other === button)));
      const correct = question.dataset.correct === value;
      const symbol = question.dataset.correct === 'true' ? '○' : '×';
      result.textContent = correct ? `正解です。答えは${symbol}。解説で条件を確認しましょう。` : `今回は不正解です。答えは${symbol}。結論を分ける条件を確認しましょう。`;
      explanation.open = true;
      update();
    }));
  });
  progress.hidden = false;
  reset.hidden = false;
  reset.addEventListener('click', () => {
    answers.clear();
    questions.forEach(question => {
      question.querySelectorAll('button[data-answer]').forEach(button => button.setAttribute('aria-pressed', 'false'));
      question.querySelector('.quiz-result').textContent = '';
      question.querySelector('.quiz-explanation').open = false;
    });
    update();
    questions[0].querySelector('button[data-answer]').focus();
  });
  update();
})();
