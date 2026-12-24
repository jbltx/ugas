# Spreadsheets

Read this only when importing gameplay data from a spreadsheet or CSV, or exporting it to one
for balancing.

## Importing

When the user gives an `.xlsx` or `.csv` file of gameplay data (rows of attributes, columns for
base values, categories):

1. Read the file (use a spreadsheet skill when one is available for `.xlsx`).
2. Map columns to schema fields. For one type's exact fields, read that type's section of
   `references/schemas.md`.
3. Write the documents. Attributes always go inside an attribute set: a controller registers
   sets only (§6.2), and an attribute is never a document of its own.
4. Validate the whole set (see SKILL.md).

## Exporting

1. Read the set's documents.
2. Flatten them into rows.
3. Write a `.csv`, or an `.xlsx` (with a spreadsheet skill) with:
   - one sheet per document type (Attributes, Effects, Abilities);
   - conditional formatting for balance flags, such as an attribute with no `min` or `max` in red.
