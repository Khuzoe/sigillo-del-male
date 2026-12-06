import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import vm from "node:vm";
import {validateMidiRollConfig, midiFace, configureMidiRolls, midiMapRandomFace, midiClone, registerMidiRollConfig} from "../integrations/khuzoe-automations/midi-roll-config.mjs";

let checks = 0;
const equal = (a, b, label) => {assert.deepEqual(a, b, label); checks++;};
const rule = (values = {}) => ({version: 1, activities: {bite: {enabled: true, attackMaxChance: 20, damageMaxChance: 50, ...values}}});
const activity = values => ({subject: {id: "bite", type: "attack", item: {_source: {flags: {"khuzoe-automations": {midiRollConfig: rule(values)}}}}}});
const activities = {bite: {type: "attack"}};
for (const value of [0, .1, 20, 50, 100, null, undefined]) {
  assert.doesNotThrow(() => validateMidiRollConfig(rule({attackMaxChance: value}), activities)); checks++;
}
for (const bad of [-1, 101, "50", NaN, Infinity, true]) {
  assert.throws(() => validateMidiRollConfig(rule({damageMaxChance: bad}), activities)); checks++;
}
for (const bad of [{activities: {missing: {enabled: true}}}, rule({when: "always"}), rule({enabled: "true"}), {activities: JSON.parse('{"__proto__":{}}')}]) {
  assert.throws(() => validateMidiRollConfig(bad, activities)); checks++;
}
for (const faces of [4, 6, 8, 10, 12, 20]) {
  const counts = Array(faces).fill(0);
  const samples = faces * 2000;
  for (let i = 0; i < samples; i++) counts[midiFace(faces, 50, (i + .5) / samples) - 1]++;
  equal(counts.at(-1), samples / 2 + 1000, `d${faces}: forced and natural maxima both count`);
  equal(counts.slice(0, -1), Array(faces - 1).fill(1000), `d${faces}: normal half covers every face uniformly`);
  equal(midiFace(faces, 100, .999999), faces, "100% boundary");
  equal(midiFace(faces, 0, 0), faces, "0% permits a natural maximum");
  equal(midiFace(faces, 0, .999999), 1, "0% permits a natural one");
  equal(midiFace(faces, 100 * 3 * 2 ** -54, 1 - Number.EPSILON / 2), 1, "fractional chance cannot round the normalized draw up to one");
}

// Execute the installed v14 DiceTerm/Die implementations, including their modifiers.
const foundryRoot = process.argv[2];
if (!foundryRoot) throw new Error("Specificare la directory Foundry DEV TEST per verificare i dadi nativi v14.");
let uniforms = [];
const context = vm.createContext({console, Roll: class Roll {}, deepClone: structuredClone,
  game: {settings: {get: () => ({})}, user: {hasPermission: () => true}},
  CONFIG: {Dice: {randomUniform: () => {assert.ok(uniforms.length, "unexpected random draw"); return uniforms.shift();}, fulfillment: {defaultMethod: "digital", methods: {digital: {}}}}}
});
vm.runInContext('Math.clamp = (n,a,b) => Math.max(a, Math.min(b,n)); Number.isNumeric = n => n !== "" && Number.isFinite(Number(n));', context);
for (const [file, name] of [["term", "RollTerm"], ["dice", "DiceTerm"], ["die", "Die"]]) {
  const source = await readFile(join(foundryRoot, "App/resources/app/client/dice/terms", file + ".mjs"), "utf8");
  vm.runInContext(source.replace(/^import .*;\r?\n/gm, "").replace("export default class", "class") + `\nglobalThis.${name} = ${name};`, context);
}
const Die = context.Die;
const originalMap = Die.prototype.mapRandomFace;
Die.prototype.mapRandomFace = function(u) {return midiMapRandomFace.call(this, originalMap.bind(this), u);};
const root = (dice, values = {}, kind = "damage") => {
  const roll = {dice, options: {}};
  configureMidiRolls([roll], activity(values), kind);
  dice.forEach(die => {die._root = roll;});
  return roll;
};
async function evaluate(die, random) {uniforms = random; await die.evaluate(); return die;}
let die = new Die({faces: 6, number: 2});
root([die]); await evaluate(die, [.2, .75]);
equal(die.total + 4, 13, "2d6 + 4 uses final faces (6 + 3), unchanged numeric bonus");
equal(Array.from(die.results, r => r.result), [6, 3], "animation receives definitive results");
equal(JSON.stringify(die.toJSON()).includes("midiRollConfig"), false, "private configuration is absent from serialized dice");
die = new Die({faces: 6, number: 2}); die.alter(2); root([die], {damageMaxChance: 100});
await evaluate(die, [.1, .3, .6, .9]); equal(die.total, 24, "critical dice follow the same distribution");
for (const [modifier, expected] of [["kh", 20], ["kl", 15]]) {
  die = new Die({faces: 20, number: 2, modifiers: [modifier]}); root([die], {}, "attack");
  await evaluate(die, [.1, .41]); equal(die.total, expected, modifier + " is applied after generation");
}
die = new Die({faces: 6, modifiers: ["r1"]}); root([die]); await evaluate(die, [.95, .2]);
equal(die.total, 6, "rerolled die also uses configured distribution"); equal(die.results[0].rerolled, true, "native reroll history preserved");
die = new Die({faces: 6}); const original = root([die], {damageMaxChance: 100});
const cloneDie = new Die({faces: 6}); const cloned = midiClone.call(original, () => ({dice: [cloneDie], options: {}})); cloneDie._root = cloned;
await evaluate(cloneDie, [.9]); equal(cloneDie.total, 6, "Roll.reroll clone retains its own policy");
die = new Die({faces: 6}); root([die], {enabled: false}); await evaluate(die, [.9]); equal(die.total, 1, "disabled config is a normal die");
die = new Die({faces: 6}); die._root = {dice: [die]}; await evaluate(die, [.9]); equal(die.total, 1, "unrelated roll is unchanged");
die = new Die({faces: 4}); root([die], {attackMaxChance: 100}, "attack"); await evaluate(die, [.9]); equal(die.total, 1, "attack bonus d4 is not weighted");
die = new Die({faces: 6}); root([die], {damageMaxChance: 100}); uniforms = []; await die.evaluate({minimize: true}); equal(die.total, 1, "explicit minimize remains authoritative");
die = new Die({faces: 6}); root([die], {damageMaxChance: 0}); uniforms = []; await die.evaluate({maximize: true}); equal(die.total, 6, "explicit maximize remains authoritative");
const first = new Die({faces: 6}), second = new Die({faces: 6});
root([first], {damageMaxChance: 100}); root([second], {damageMaxChance: 0});
uniforms = [.99, .99]; await Promise.all([first.evaluate(), second.evaluate()]);
equal([first.total, second.total], [6, 1], "concurrent rolls cannot exchange policies");

const incomingTarget = chance => ({actor: {_source: {flags: {"khuzoe-automations": {midiRollConfig: {incomingAttackLowChance: chance}}}}}});
function attackDistribution(targets, outgoing, message) {
  const main = new Die({faces: 20}), bonus = new Die({faces: 20});
  const config = outgoing === undefined ? {subject: {id: "bite", type: "attack", item: {}}} : activity(outgoing);
  if (targets) config.workflow = {targets: new Set(targets)};
  const roll = {dice: [main, bonus]};
  main._root = bonus._root = roll;
  configureMidiRolls([roll], config, "attack", message);
  const counts = Array(20).fill(0);
  const samples = 140000; // Exact counts for both a forced d7 range and the full d20.
  for (let i = 0; i < samples; i++) counts[main.mapRandomFace((i + .5) / samples) - 1]++;
  equal(bonus.mapRandomFace(.98), originalMap.call(bonus, .98), "second d20 in the formula stays ordinary");
  return counts;
}
equal(attackDistribution([incomingTarget(40)]), [...Array(7).fill(12200), ...Array(13).fill(4200)], "40% forced low plus 60% normal d20");
equal(attackDistribution([incomingTarget(0)]), Array(20).fill(7000), "0% permits every face equally");
equal(attackDistribution([incomingTarget(100)], {attackMaxChance: 100}), [...Array(7).fill(20000), ...Array(13).fill(0)], "100% includes 7 and excludes 8");
equal(attackDistribution([incomingTarget(40),incomingTarget(40)], {attackMaxChance: 10}), [...Array(7).fill(11500), ...Array(12).fill(3500), 17500], "both forced shares plus ordinary outcomes in all three groups");
equal(attackDistribution([incomingTarget(75)], {attackMaxChance: 50}), [...Array(7).fill(15000), ...Array(12).fill(0), 35000], "target takes priority when probabilities exceed 100%");
equal(attackDistribution([], {attackMaxChance: 50}), [...Array(19).fill(3500),73500], "50% forced natural 20 results in 52.5% twenties");
for (const targets of [[],[incomingTarget(null)],[incomingTarget("25")],[incomingTarget(100), incomingTarget(0)],[incomingTarget(50),{}]]) {
  equal(attackDistribution(targets), Array(20).fill(7000), "ordinary or mixed shared attack");
}
globalThis.fromUuidSync = uuid => uuid === "Actor.defender" ? incomingTarget(100).actor : null;
const targetMessage = {data:{flags:{dnd5e:{targets:[{uuid:"Actor.defender"}]}}}};
equal(attackDistribution(undefined, undefined, targetMessage)[7], 0, "non-Midi attack uses the Actor captured on its chat message");
equal(attackDistribution([], undefined, targetMessage)[7], 7000, "empty Midi workflow takes priority over a stale selection");
delete globalThis.fromUuidSync;
for (const [modifier, expected] of [["kh", 18], ["kl", 5]]) {
  const main = new Die({faces:20,number:2,modifiers:[modifier]});
  const roll = {dice:[main]}; main._root = roll;
  configureMidiRolls([roll], {...activity({enabled:false}), workflow:{targets:new Set([incomingTarget(50)])}}, "attack");
  await evaluate(main,[.3,.56]);
  equal(main.total,expected,"incoming chance applies to each draw before " + modifier);
}
let hooks = [], wrappers = [];
const damageTarget = chance => ({actor:{_source:{flags:{"khuzoe-automations":{midiRollConfig:{incomingDamageLowChance:chance}}}}}});
function bindDamage(dice, workflow, outgoing, activityType = "damage", damageType = "fire", message) {
  const config = activity({damageMaxChance:outgoing});
  config.subject.type = activityType;
  config.workflow = workflow;
  const roll = {dice,options:{type:damageType}};
  configureMidiRolls([roll], config, "damage", message);
  for (const die of dice) die._root = roll;
  return roll;
}
function damageCounts(faces, workflow, outgoing, activityType, damageType, message) {
  const die = new Die({faces});
  bindDamage([die],workflow,outgoing,activityType,damageType,message);
  const lowFaces = Math.floor(faces / 2), samples = 100 * lowFaces * faces;
  const counts = Array(faces).fill(0);
  for (let i = 0; i < samples; i++) counts[die.mapRandomFace((i + .5) / samples) - 1]++;
  return counts;
}
const damageWorkflow = chance => ({targets:new Set([damageTarget(chance)])});
for (const faces of [2, 3, 4, 6, 8, 10, 12, 20, 100]) {
  const lowFaces = Math.floor(faces / 2), upperFaces = faces - lowFaces;
  equal(damageCounts(faces,damageWorkflow(75)), [...Array(lowFaces).fill(75 * faces + 25 * lowFaces), ...Array(upperFaces).fill(25 * lowFaces)], `75% forced low, 25% full d${faces}`);
}
equal(damageCounts(8,damageWorkflow(0)), Array(8).fill(400), "0% is an ordinary d8");
equal(damageCounts(8,damageWorkflow(50)), [600,600,600,600,200,200,200,200], "50% forced 1–4 on d8 produces 75% low outcomes overall");
equal(damageCounts(6,damageWorkflow(60),10), [450,450,450,90,90,270], "60% forced low, 10% forced maximum, 30% normal d6");
equal(damageCounts(6,damageWorkflow(75),50), [450,450,450,0,0,450], "target priority caps outgoing damage maximum");
const protectedTarget = damageTarget(100), ordinaryTarget = damageTarget(null);
const sharedDamage = {targets:new Set([ordinaryTarget,protectedTarget])};
equal(damageCounts(6,sharedDamage,100), [0,0,0,0,0,1800], "mixed targets preserve outgoing rule");
equal(damageCounts(6,{...sharedDamage,hitTargets:new Set([protectedTarget])},100,"attack"), [600,600,600,0,0,0], "only the hit target receives attack damage");
equal(damageCounts(6,{...sharedDamage,hitTargets:new Set([ordinaryTarget]),hitTargetsEC:new Set([protectedTarget])},100,"attack"), [0,0,0,0,0,1800], "partial hit also shares the attack damage");
equal(damageCounts(6,damageWorkflow(100),undefined,"save"), [600,600,600,0,0,0], "saving throw damage is covered");
equal(damageCounts(6,{targets:new Set([incomingTarget(100)])}), Array(6).fill(300), "attack-only target rule cannot weight damage dice");
equal(attackDistribution([protectedTarget]), Array(20).fill(7000), "damage-only target rule cannot weight attack dice");
globalThis.CONFIG = {DND5E:{healingTypes:{healing:{},temphp:{},maximum:{}}}};
for (const type of ["healing","temphp","maximum"]) equal(damageCounts(6,damageWorkflow(100),undefined,"attack",type), Array(6).fill(300), "incoming rule skips " + type);
globalThis.fromUuidSync = uuid => uuid === "Actor.defender" ? protectedTarget.actor : null;
equal(damageCounts(6,undefined,undefined,"damage","fire",targetMessage), [600,600,600,0,0,0], "non-Midi damage uses the captured target");
delete globalThis.fromUuidSync;
const criticalD6 = new Die({faces:6,number:1}), extraD8 = new Die({faces:8});
criticalD6.alter(2);
const mixedRoll = bindDamage([criticalD6, extraD8],damageWorkflow(100));
await evaluate(criticalD6,[.1,.99]); await evaluate(extraD8,[.99]);
equal([criticalD6.total,extraD8.total,criticalD6.total+extraD8.total+5],[4,4,13],"critical and mixed dice each use their own half before a flat bonus");
equal(JSON.stringify(mixedRoll.options).includes("Chance"),false,"target percentage stays outside serialized roll options");
globalThis.Hooks = {on: (name, handler) => hooks.push([name, handler])};
globalThis.libWrapper = {register: (...args) => wrappers.push(args)};
globalThis.game = {modules: new Map([["khuzoe-automations", {}]])};
registerMidiRollConfig(); registerMidiRollConfig();
equal(hooks.length, 2, "hooks register once"); equal(wrappers.length, 2, "wrappers register once");
const damageHook = hooks.find(([name]) => name === "dnd5e.postDamageRollConfiguration")[1];
const damageParts = ["slashing", "fire", "healing"].map(type => {
  const roll = {dice:[new Die({faces:8})], options:{type}};
  roll.dice[0]._root = roll;
  return roll;
});
globalThis.fromUuidSync = uuid => uuid === "Actor.defender" ? protectedTarget.actor : null;
damageHook(damageParts, {subject:{id:"blade",type:"attack",item:{}}}, {},targetMessage);
for (const roll of damageParts) await evaluate(roll.dice[0],[.9]);
equal(damageParts.map(({dice}) => dice[0].total),[4,4,originalMap.call(damageParts[2].dice[0],.9)],"registered damage hook weights both damage types and leaves a healing component ordinary");
delete globalThis.fromUuidSync;
equal(game.modules.get("khuzoe-automations").api.midiRollConfig.version, 1, "sync capability advertised");
const selfActor = {_source:{flags:{"khuzoe-automations":{midiRollConfig:{incomingAttackLowChance:100,incomingDamageLowChance:100}}}}};
const selfToken = {actor:selfActor}, otherToken = {actor:{flags:{}}};
async function rollAgainstSelf(kind, target, workflow, message) {
  const faces = kind === "attack" ? 20 : 6;
  const die = new Die({faces}), roll = {dice:[die],options:{}};
  die._root = roll;
  const subject = {id:"testSelf",type:"attack",target,actor:selfActor,item:{actor:selfActor}};
  const hook = hooks.find(([name]) => name === (kind === "attack" ? "dnd5e.postAttackRollConfiguration" : "dnd5e.postDamageRollConfiguration"))[1];
  hook([roll],{subject,workflow},{},message);
  await evaluate(die,[.99]);
  return die.total;
}
const selfActivity = {affects:{type:"self"}}, targetedActivity = {affects:{type:"creature"}};
const selfWorkflow = {actor:selfActor,targets:new Set([selfToken]),hitTargets:new Set([selfToken])};
for (const [kind, expected] of [["attack",7],["damage",3]]) {
  const ordinary = originalMap.call(new Die({faces:kind==="attack"?20:6}),.99);
  equal(await rollAgainstSelf(kind,targetedActivity,selfWorkflow),expected,"explicitly targeting own token applies own " + kind + " rule");
  equal(await rollAgainstSelf(kind,selfActivity,undefined,{data:{flags:{dnd5e:{targets:[otherToken]}}}}),expected,"native self activity ignores unrelated selected token");
  equal(await rollAgainstSelf(kind,selfActivity,{actor:selfActor,targets:new Set()}),expected,"self activity with no token uses its Actor");
  equal(await rollAgainstSelf(kind,selfActivity,{targets:new Set([otherToken])}),ordinary,"explicit Midi target override takes precedence");
  equal(await rollAgainstSelf(kind,{range:{units:"self"},affects:{type:"creature"},template:{type:"cone"}},undefined),ordinary,"self range alone does not make caster the target");
}
console.log(`Midi roll configuration: ${checks} checks passed (native Foundry v14 dice).`);
