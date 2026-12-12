# Theme workspace

This small application exercises extraction across a project route, a required React context, a TypeScript path alias, a CSS Module and an asynchronous persistence service. It uses public sample data. The application was built for this evaluation.

## Try the original

Install the repository dependencies at the root. From this directory run `npm run dev -- --port 5191`, then open [the sample project](http://127.0.0.1:5191/projects/public-project/editor). The original uses a local Vite dev middleware for GET and PUT requests. Saved changes persist across reloads until the dev server exits. A static build of the original app still needs its API.

## Extract the editor

From this directory in a second terminal, run the following commands once using an unused output directory.

```sh
node ../../skills/playable-hero/scripts/scaffold-demo.mjs \
  --project . --entry src/features/ThemeEditor.tsx --export ThemeEditor \
  --adapter demo-adapters/Provider.tsx \
  --overrides demo-adapters/overrides.json --out demo
node demo/typecheck.mjs
npm exec -- vite build --config demo/vite.config.mjs
npm exec -- vite preview --config demo/vite.config.mjs --port 5192
```

The demo provider supplies a public workspace identity and route. The module override substitutes in-memory storage with a short delay. Restart demo restores initial values and invalidates pending writes. Both versions use the original sRGB contrast calculation, cover preview and CSS exporter.

## Compare the workflow

With both servers running, use a third terminal in this directory. Pass the actual port numbers if Vite selected other ports.

```sh
node ../../skills/playable-hero/scripts/verify-demo.mjs \
  --project . --scenario scenario.json \
  --source-url http://127.0.0.1:5191/projects/public-project/editor \
  --demo-url http://127.0.0.1:5192/ --out comparison.json
```

The 390px scenario checks invalid input, light and dark foreground selection, computed contrast and radius, save confirmation, the digest of the downloaded CSS and restored defaults. It resets and saves the **sample project** on both sides. The comparison covers the selected editor interactions. It makes no claim about backend persistence guarantees or real authentication.
