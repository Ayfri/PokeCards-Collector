import adapter from '@sveltejs/adapter-cloudflare';
import {sveltekit} from '@sveltejs/kit/vite';
import {vitePreprocess} from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import {defineConfig} from 'vite';

export default defineConfig(({mode}) => ({
	build: {
		chunkSizeWarningLimit: 1000,
		minify: true,
	},
	css: {
		/** Deprecated for `dev.sourcemap.css`, which `@tailwindcss/vite` 4.3.5 does not read yet: its rules would lose their source file in DevTools. */
		devSourcemap: mode === 'development',
	},
	environments: {
		ssr: {
			optimizeDeps: {
				/** The adapter leaves this scan without entries, so `vite dev` met each dependency mid-request, reloaded and answered that page with a 500. */
				entries: ['src/hooks.server.ts', 'src/routes/**/*.{svelte,ts}'],
			},
		},
	},
	plugins: [
		tailwindcss(),
		sveltekit({
			adapter: adapter(),
			onwarn: (warning, handler) => { if (!warning.code.startsWith('a11y_')) handler(warning); },
			preprocess: vitePreprocess(),
		}),
	],
	server: {
		fs: {
			allow: ['.'],
		},
	},
	ssr: {
		/** Kit 3 needs `cookie` 2 while `@supabase/ssr` hoists `cookie` 1 to the root, so Kit's copy is inlined instead of resolved from `.svelte-kit/output`. */
		noExternal: ['cookie'],
	},
}));
