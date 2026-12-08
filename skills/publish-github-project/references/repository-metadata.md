# GitHub repository metadata

GitHub repository cards show metadata that is separate from the repository README. A polished README alone does not populate the description or Topics shown in search and profile lists.

## Required metadata decision

Before a new repository is created, derive or ask for:

- **Description**: one concrete sentence, normally 60–140 characters, stating what the project is and who it helps. Do not repeat the repository name or claim an unverified production status.
- **Topics**: 3–10 lowercase, short, truthful terms describing the domain, primary technologies, and maturity. Use GitHub topic syntax: letters, numbers, and hyphens; avoid private names, customer names, or speculative integrations.
- **Homepage**: only when there is a stable public demo, documentation site, or product page. Do not use `localhost`, a temporary preview, or a private internal URL.
- **Visibility**: private by default for new repositories unless the user explicitly chooses public.
- **Default branch**: normally `main`; verify after creation.

For an existing repository, preserve current metadata unless the user explicitly asks to revise it. A user asking to publish a newly created repository has authorized setting the confirmed metadata as part of that publish operation; public visibility, repository deletion, archiving, and collaborator changes still require explicit authority.

## Commands

Using GitHub CLI, after the repository exists:

```shell
gh repo edit OWNER/REPO \
  --description "Concrete project description"
gh repo edit OWNER/REPO --add-topic topic-one --add-topic topic-two
gh repo edit OWNER/REPO --homepage https://example.com
```

Set a new repository's decided visibility when creating it. Do not bundle a visibility change into routine metadata edits on an existing repository. On Windows shells, keep each command as a single invocation or use the tool's structured arguments; do not expose tokens in command text. If no homepage exists, omit the flag. If a topic is rejected, report it and continue with the remaining approved topics rather than silently replacing it.

## Verification

After push, verify through GitHub API or `gh repo view`:

```shell
gh repo view OWNER/REPO --json name,isPrivate,defaultBranchRef,description,homepageUrl,repositoryTopics,url
```

The final report should include the repository URL, visibility, default branch, description, topics, and remote commit SHA. If remote Git transport is unavailable but the GitHub API responds, use the API as evidence and state the transport limitation.

## Search by purpose

Use the words someone might type when they know the job they need done. Keep queries supplied by the user verbatim. When choosing queries yourself, use the task and the terms its audience uses. Include both languages when the project serves both audiences. Leave out the owner, repository name and search qualifiers that would give away the answer.

For full public discovery checks, prepare at least ten distinct queries. Cover tasks a newcomer might type, platform or tool names, and specific failures or desired results. Include both languages for bilingual audiences. Keep any user-supplied wording verbatim. Avoid filling the set with phrases copied from About. GitHub repository search normally considers name, description and topics. README text requires an explicit qualifier. [GitHub search scope](https://docs.github.com/en/search-github/searching-on-github/searching-for-repositories)

1. For an existing public repository, save its current description and topics, then run `before` while those fields are still live. For a new public repository, take the first measurement after publication and label it as the initial observation.
2. For an authorized metadata change, work the relevant task or output into the description and choose topics for features the project actually provides. Read both fields back from GitHub.
3. Run `after` with the saved baseline, using the same search access. It reuses the repository and queries in the same order. Save the two files outside the published tree.

The example below demonstrates a focused two-query check. For a full review, add `--full-review` to `before` and repeat `--query` for all ten or more terms. The flag normalizes whitespace and case only to count distinct inputs. The saved queries retain their exact spelling. Anonymous requests may be throttled. Keep partial records and repeat inconclusive runs after the limit resets, or choose the same signed-in access for a fresh pair.

From the root of this skill, substitute the public repository and your reader's queries. Run the second command after the change.

```sh
python scripts/check_purpose_search.py before OWNER/REPO --query "检查 README 链接" --query "check readme links" --out ../search-before.json
python scripts/check_purpose_search.py after --baseline ../search-before.json --out ../search-after.json
```

The default request is anonymous. To use an authenticated GitHub CLI session, add `--transport gh` when creating the baseline and use the same account for the follow-up. Signed-in results can include repositories visible to that account. The report counts their positions and withholds nonpublic names.

Compare each query separately. The search uses GitHub's repository search API with its default Best match order and inspects the first 100 results. Report the timestamp, total matches, number inspected, and the repository's one-based position when returned. If the repository was absent, give the number of results inspected. A request error or incomplete response limits what can be concluded. If indexing may still be catching up, preserve the immediate result and write any later run to a new file. An observed change in position alone does not establish which field caused it, search volume, or impact on stars.

Report coverage as hits over conclusively measured queries, with incomplete counts alongside. Keep zero matches, absence among all results and absence in the first 100 distinct. Only compare numerical ranks for terms found in both runs. Highlight regressions as well as gains. A sole match says little about broad discovery.

If priority terms miss, compare their intent with actual project capabilities and the live description and topics. Suggest the smallest truthful wording improvement. Apply it within existing authorization, verify the fields and replay the same baseline into a fresh file. If indexing is still changing, preserve each observation with its timestamp. Stop when remaining gaps reflect scope, unavailable evidence or lack of authority. Avoid repeated metadata churn for ranking alone.
