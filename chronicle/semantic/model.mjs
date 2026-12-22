import { homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync } from 'node:fs';

export const revision = '2c4055b12046f11709e9df2c122e59ffbdc2f900';
export const assets = [
  ['tokenizer_config.json',496,'3f5961b9ac86288cccdb97f32fb848d6187c78e1603958c53f3ea1f296b7d8a2'],
  ['tokenizer.json',17082913,'b60b6b43406a48bf3638526314f3d232d97058bc93472ff2de930d43686fa441'],
  ['onnx/model_quantized.onnx',118308126,'66fc00f5f29afcaff34092e1bdd20008ca3918265a82fb9695a551e510cc4ebc']
];

export function modelDir() {
  const normal = process.env.LOCALAPPDATA || process.env.XDG_DATA_HOME || join(homedir(),'.local','share');
  const candidate = root => join(root,'KhuzoeChronicle','Models','minilm-'+revision.slice(0,8));
  const dirs = [candidate(normal),candidate(join(homedir(),'AppData','Local'))];
  return dirs.find(dir=>assets.every(([file])=>existsSync(join(dir,file)))) || dirs[0];
}
