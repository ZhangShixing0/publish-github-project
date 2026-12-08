# README language editions

For a public launch or full public redesign, default to Chinese and English. Preserve the primary language and follow explicit language, audience or scope choices. Maintain existing translations when their shared facts change. Keep small, unrelated fixes focused.

## Identity and switching

- For a Chinese/English README, use `README.md` as the chosen default and `README.en.md` (or the established locale filename) as the other complete edition.
- Keep one semantic H1 and one displayed project name per edition by default: `<h1>GitHub 项目发布助手</h1>` in Chinese and `<h1>GitHub Project Publisher</h1>` in English, for example. A name may naturally mix languages. Do not automatically append a translated subtitle or use `<br><sub>` to stack two names just because language switching exists. Retain a bilingual heading only when the user explicitly chooses it. Natural wrapping on a narrow screen is acceptable; keep the code/package identifier unchanged.
- Put a separate centered switch immediately after the H1, before the Hero. Use relative Markdown links in both files, including the current language; bold the current choice. Do not hardcode `main`, so preview branches and forks continue to work.

```markdown
**[简体中文](README.md)** · [English](README.en.md)
```

In the English edition, move the bold emphasis to English. The language switch is separate from section navigation and badges. Switching opens the other README; GitHub does not automatically translate content or guarantee that it retains the current scroll position.

## Keep content in sync

- Translate the useful content, tables, prompts, notices, captions, and alt text, not just headings. Match capabilities, omissions, prerequisites, version, license, authorization boundaries, and verification claims.
- Share version/license badges and other language-neutral assets. Translate text-heavy workflow diagrams when needed. Existing bilingual brand art can remain shared; do not invent a translated product interface.
- Translate heading anchors and navigation links within each edition. Keep code paths, package identifiers, runnable commands, and actual repository URLs correct. Translate the primary setup and verification path, including example prompts and illustrated instructions. Test that translated names agree across snippets. Link paired tutorials in both directions. Label any untranslated secondary guides with their language.
- When editing a maintained claim or step, update every supplied edition in the same change. Review a section-by-section mapping; structural checks cannot establish semantic translation parity.

## Verify each edition

```shell
python /path/to/skill/scripts/verify_project.py /path/to/repo --strict --visual --paired-readme README.en.md
python /path/to/skill/scripts/verify_project.py /path/to/repo --strict --visual --readme README.en.md --paired-readme README.md
```

`--readme` checks the selected file and resolves its assets relative to that file. A publication plan records the default README baseline, so use `--plan` on a separate default-README invocation. For the standard sibling filenames, `--paired-readme` checks both relative targets below each title. Review the translation and actual browser navigation separately. For an existing nonstandard layout, verify the equivalent paths directly.

After an authorized publication, open both GitHub pages and click each language switch. Check that the branch is retained, section anchors work, shared images load, translated diagrams remain readable, titles stay centered, and mobile/light/dark layouts remain usable. Do not report a full English documentation set when only the README has been translated.
