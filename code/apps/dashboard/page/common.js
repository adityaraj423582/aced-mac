/** What both pages of the dashboard need. */
export const $ = (id) => document.getElementById(id);
export const copyOf = (id) => $(id).content.firstElementChild.cloneNode(true);

export const clock = (ms) =>
  new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
export const isToday = (ms) => new Date(ms).toDateString() === new Date().toDateString();

/** Asks the program behind the page. What it says went wrong is written for the owner. */
export async function call(name, ...given) {
  const answer = await window.desk[name](...given);
  if (answer.error) throw new Error(answer.error);
  return answer;
}

/** Runs what a button stands for: it waits meanwhile, and a problem is told beside it. */
export async function run(button, problem, work, failed) {
  if (button.disabled) return;
  button.disabled = true;
  problem.textContent = '';
  try {
    await work();
  } catch (error) {
    problem.textContent = error.message;
    failed?.();
  }
  button.disabled = false;
}

/**
 * A button that asks once more, in the same place, instead of in a window of its own. What it says
 * at `first` and `then` may depend on what is there.
 */
export function twice(button, first, then, work) {
  const calm = () => {
    delete button.dataset.sure;
    button.textContent = first();
  };
  button.addEventListener('blur', calm);
  button.addEventListener('click', () => {
    if ('sure' in button.dataset) return void work().then(calm);
    button.dataset.sure = '';
    button.textContent = then();
  });
  return calm;
}
