// Self-contained Node script executed inside a sandbox container. It receives
// already-resolved npx package specs as argv and removes only matching _npx
// entries from that process's own npm cache directory. Compatible down to
// older Node builds that lack fs.rmSync.
export const NPX_CACHE_CLEANER_SCRIPT = [
  "const fs=require('fs'),path=require('path');",
  'const specs=process.argv.slice(1);',
  "const names=new Set(specs.map(s=>{const i=s.lastIndexOf('@');return i>0?s.slice(0,i):s;}));",
  "const base=process.env.npm_config_cache||path.join(process.env.HOME||'/home/mcp','.npm');",
  "const dir=path.join(base,'_npx');",
  "const rm=(p)=>{if(!fs.existsSync(p))return;if(fs.rmSync)fs.rmSync(p,{recursive:true,force:true});else fs.rmdirSync(p,{recursive:true});};",
  'let entries=[];try{entries=fs.readdirSync(dir);}catch{console.log("CLEANED:0");process.exit(0);}',
  'let removed=0,failed=0;',
  'for(const e of entries){if(!/^[a-zA-Z0-9_.-]+$/.test(e)||e==="."||e==="..")continue;try{',
  "const m=JSON.parse(fs.readFileSync(path.join(dir,e,'package.json'),'utf8'));",
  'const pk=m._npx&&m._npx.packages;',
  'const match=Array.isArray(pk)?pk.some(p=>specs.includes(p)):m.dependencies&&typeof m.dependencies==="object"&&Object.keys(m.dependencies).some(n=>names.has(n));',
  'if(match){rm(path.join(dir,e));removed++;}',
  '}catch(err){failed++;if(process.stderr)process.stderr.write(String(err&&err.message||err)+"\\n");}}',
  'console.log("CLEANED:"+removed);',
  'if(failed>0)process.exitCode=1;',
].join('');

const shellQuote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

export const buildNpxSelfCleanSpawn = (
  command: string,
  args: string[],
  specs: string[],
): { command: string; args: string[] } => {
  if (command !== 'npx' || specs.length === 0) return { command, args };
  const cleanCmd = `node -e ${shellQuote(NPX_CACHE_CLEANER_SCRIPT)} ${specs
    .map(shellQuote)
    .join(' ')}`;
  return {
    command: '/bin/sh',
    args: ['-c', `${cleanCmd}; exec "$@"`, 'onehub-cache-refresh', command, ...args],
  };
};
