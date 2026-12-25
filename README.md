# valentinproux.github.io

Portfolio of Valentin Proux, Data Scientist & Applied AI Engineer: https://valentinproux.github.io

Plain HTML, CSS and JavaScript, no build step and no dependency.

- `index.html`: the page, then one `<dialog>` per case study (`#edf`, `#thesis`, `#fraud`...)
- `js/field.js`: the particle swarm (WebGL); each `.stage[data-form]` names a formation
- `js/site.js`: section colours, switches, the luck simulator, the real-time races, the case studies
- `css/site.css`: styles; the seven colour grounds are at the top

To preview: `python3 -m http.server`, then open http://localhost:8000.
