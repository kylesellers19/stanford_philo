# Film philosophy
Matches films that took over $1M domestically (2000-2024, summed from daily Box Office Mojo data) to Stanford Encyclopedia entries, using Wikipedia plot text.

    python3.12 -m venv .venv && .venv/bin/pip install fastembed numpy mwparserfromhell
    .venv/bin/python wiki.py films.csv work/films.json     # Wikipedia leads + plots
    .venv/bin/python wiki.py films_2025_2026.csv work/films2.json
    .venv/bin/python fix_titles.py work/films_all.json work/missing.json work/films.json work/films2.json   # pin odd titles, merge
    .venv/bin/python embed_sep.py <sep.db> work/vec        # local only
    .venv/bin/python match.py work/films_all.json work/vec <sep.db> work/out

`work/` is git-ignored: SEP text and vectors, and the film text, stay on your machine.

fastembed does not install on Python 3.15 yet; 3.12 works. Results are in `results/`.
