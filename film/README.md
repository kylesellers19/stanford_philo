# Film philosophy
Matches films that took over $1M domestically (2000-2024, summed from daily Box Office Mojo data) to Stanford Encyclopedia entries, using Wikipedia plot text.

    python3 -m venv .venv && .venv/bin/pip install fastembed numpy mwparserfromhell
    .venv/bin/python wiki.py films.csv work/films.json     # Wikipedia leads + plots
    .venv/bin/python embed_sep.py <sep.db> work/vec        # local only
    .venv/bin/python match.py work/films.json work/vec <sep.db> work/out

`work/` is git-ignored: SEP text and vectors, and the film text, stay on your machine.
