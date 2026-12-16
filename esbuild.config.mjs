import esbuild from 'esbuild';

await esbuild.build({ entryPoints: ['src/main.ts'], bundle: true, external: ['obsidian'], format: 'cjs', target: 'es2020', outfile: 'main.js', sourcemap: 'inline', treeShaking: true, loader: { '.md': 'text' } });
