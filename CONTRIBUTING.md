# Contributing

- **Pages:** add only public-domain or openly licensed material. Fill in provenance and rights for each document, and say in the rights note why the material is free to use (for example: "published 1952 without a copyright notice", "Project Gutenberg #26113").
- **Reviewing:** a page counts as reviewed when every block has the right label, captions are linked to their pictures, and running headers and page numbers are marked `PAGE_FURNITURE`. One row or round is one `STEP`, with its label ("Row 3:") included.
- **Code:** run `npm run check` (TypeScript) and `npm run build` before sending a pull request. Keep `python/common.py` LABELS in step with `src/core/schema.ts`.
- **Parser changes:** add a test page for the case you fixed.
