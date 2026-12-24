import { useState } from "react";

export function useEdits<T>(initial: T) {
  const [stack, set] = useState({ before: [] as T[], value: initial, after: [] as T[], group: "", time: 0 });
  function edit(next: T | ((value: T) => T), group = "") {
    const time = Date.now();
    set(s => ({
      before: group && s.group === group && time - s.time < 450 ? s.before : [...s.before.slice(-59), s.value],
      value: next instanceof Function ? next(s.value) : next,
      after: [], group, time,
    }));
  }
  return { value: stack.value, edit,
    reset: (value:T) => set({value,before:[],after:[],group:'',time:0}),
    undo: stack.before.length ? () => set(s => !s.before.length ? s : ({
      before: s.before.slice(0,-1), value: s.before.at(-1)!, after: [s.value,...s.after], group:"", time:0 })) : undefined,
    redo: stack.after.length ? () => set(s => !s.after.length ? s : ({
      before: [...s.before,s.value], value: s.after[0]!, after: s.after.slice(1), group:"", time:0 })) : undefined,
  };
}
