import { createSimulator, readScenario, rowsFor } from './session.mjs';
import { validateResult } from '../index.mjs';
import { resolveAreaRoll } from './area-roll.mjs';

let engine, controller, pending, sequence = 0;
const send = (type,data = {}) => self.postMessage({type,...data});
function stop() {
  controller?.abort();
  pending?.reject(controller.signal.reason);
  pending = null;
}
function decide(question,onMove) {
  return new Promise((resolve,reject) => {
    pending = {question,onMove,resolve,reject,key:++sequence};
    send('prompt',{question,key:sequence});
  });
}
self.onmessage = async ({data}) => {
  try {
    if (data.type === 'init') {
      engine = createSimulator(data.manifest);
      send('ready');
    } else if (data.type === 'stop') stop();
    else if (data.type === 'answer') {
      if (!pending || data.key !== pending.key) return;
      const {question:q,resolve} = pending;
      try {
        if (q.kind === 'area-roll') resolveAreaRoll(q.args,q.targets,data.value);
        else if (q.kind === 'rows') rowsFor(data.value);
        else if (q.needsReply) validateResult(q.op,q.args,data.value);
        if (data.points) pending.onMove?.(data.points);
        pending = null;
        resolve(data.value);
      } catch (e) { send('invalid',{message:e.message}); }
    } else if (data.type === 'run' && !controller) {
      controller = new AbortController();
      try {
        const plan = readScenario(data.plan);
        const sim = plan.draft ? createSimulator(plan.draft) : engine;
        const {events,...report} = await sim.run(plan,{mode:data.mode,signal:controller.signal,
          emit:event => send('event',{event}),decide});
        send('end',{report});
      } finally { controller = null; pending = null; }
    }
  } catch (e) {
    send('failed',{message:e.message});
  }
};
