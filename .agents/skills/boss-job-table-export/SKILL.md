---
name: boss-job-table-export
description: Collect new BOSS Zhipin posts and export the next version of the numbered job table for get_jobs「Excel 代投」, with a greeting script per row. Use for 收集或检查 BOSS 新岗位, 更新或导出岗位表, 出新一版岗位 Excel, 准备代投岗位清单. Never applies or messages HR.
---

# BOSS Job Table Export

Collect new BOSS Zhipin posts, deduplicate them against everything already seen, and deliver the next version of the numbered Excel job table with a greeting script per row. The get_jobs「Excel 代投」page imports that table, so its layout and wording are a contract, not a preference.

## Run it in this project

The workflow and its rules come from Muse as they were. Only the tools and the file locations are mapped onto this repository, plus the hand-off to get_jobs.

- `browser.browse` is whatever browser tool the current agent has. Keep the get_jobs browser profile under `browser-data/` out of the search, because it is where get_jobs keeps its BOSS login, and the search runs without login unless the user asks for that session.
- `muse.exec` is the agent's shell tool.
- Muse memory is agent memory when the agent has one. Whatever memory cannot supply comes from the files in the workspace, or from asking the user once.
- The goal workspace is `boss-job-table/` in the project root, unless the user names another folder. It is git-ignored because it holds personal data. It keeps:
  - `profile.md`, with the resume facts, the verified documents and the search criteria: city scope, experience range, education, salary target, preferred directions in presentation order, the keyword set and the HR framing rules.
  - `seen-list.md`, the seen list with the check log at its end.
  - every version of the Excel table.

## Collect the inputs first

- Read the current table before you start any new run so you keep its numbering, wording and HR rules intact.
- Read the resume and the user's stated search criteria from agent memory, from the workspace profile and from the current table header, including city scope, experience range, education, salary target and preferred directions in presentation order.
- Read the seen list markdown that holds every known post with its job detail link, plus the check log at its end.
- Treat the seen list as the single source of truth for what counts as new, and never rebuild it from a chat summary.
- When the workspace has no seen list, ask the user for it before searching, and start an empty one only when the user says none exists. A new seen list is a table of number, company, title and job detail link, with each excluded post and its reason, and the check log as dated entries at its end.

## Search for new posts

- Search BOSS Zhipin through the browser tool without logging in, unless the user has logged in and asked you to use that session.
- Use the same keyword set every run, one search per keyword, and read only the first screen of each search, which shows about 15 posts per keyword.
- Enter each search from the BOSS home page search box, because opening a search URL directly is more likely to hit the security check page.
- Record company, title, district, experience, education and the direct job detail link for every candidate, and record salary only when the page shows a real figure.
- Treat salary shown as two asterisks as not visible without login, and write it as unverified in the table rather than guessing a figure.
- Treat a post as new only when its link is absent from the seen list and it appears on that day's first screen, because BOSS does not show a publish date without login.
- Never invent a salary, a publish date or a job detail link, and never present a search snippet salary as verified.

## Handle the login wall

- Stop trying more keywords after three blocked attempts in one run, and log the block with the time, the keyword tried and the page behaviour you saw.
- Fall back to public web search snippets only as a stopgap, and mark every snippet result as unverified and not from BOSS.
- Never count a non BOSS post toward the numbered list, and never push a snippet post as a new BOSS post.
- Tell the user plainly that the check was blocked and that logging in to BOSS is what unblocks the next run.

## Deduplicate and verify

- Deduplicate by the job detail link alone, because search pages sometimes pair a title with the wrong link.
- Recheck any candidate the browser first reports as new against the full seen list link by link, since a partial list can falsely report known posts as new.
- Open the detail page of each priority new post and confirm that the company name and title on the detail page match the search page before you number it.
- Leave the remaining new posts marked as search page only, and say so in the table note and in your delivery message.
- Exclude posts that are not product manager roles, internships, student only posts and创业伙伴 style non standard listings, and record each exclusion with its reason in the check log.
- Flag posts whose list experience differs from the job description, whose stated location is outside the target city, or whose direction is only weakly related, instead of silently dropping them.

## Build the Excel table

- Copy the previous version as the base for the next version, and never renumber the old rows.
- When no previous version exists, build the first version from the layout in [references/table-format.md](references/table-format.md) instead of inventing one.
- Name the new file with the date, the next version number and the new total, following the existing pattern of date, version and job count.
- Keep three sheets with the existing names for the job list, the document to job mapping and the screening criteria with communication rules.
- Keep the job list layout of three header rows plus a column header row, with the title and total in row one, the candidate profile in row two, the important note in row three and the column headers in row four.
- Freeze the pane below the column header row and keep the filter on the header row.
- Keep the 14 columns in their existing order, namely number, priority, company, title, district, experience, education, salary, matching direction, fit and strengths, risk and gaps, job detail link, greeting script and status.
- Keep the existing column widths, with the fit column wide, the risk column wide, the link column wider and the greeting column widest.
- Append each new post as a new numbered row in the order it was found, grouped by experience band with the preferred experience band first.
- Put the direct job detail link in the link column and make it clickable, and leave the cell marked for login review when no direct link exists instead of inventing one.
- Mark every salary as unverified when BOSS was not logged in, and keep the same wording across all rows.
- Update the title row, the important note row and the footer rows with the new total, the new number range, how many posts were checked, how many were excluded as already known and how the new posts were verified.
- Add a footer row with the usage advice, naming the top two posts to contact first and reminding the user to send the greeting first and the resume only after HR replies.
- Reopen the finished file with the shell and a small Python check using openpyxl, and confirm the row count, that every new row has a link or the login review mark and a greeting script, that no old number changed, and that every status marker in the file, inherited ones included, is one of the four below.
  - Report any status note outside the four, because that row would be pre-selected, and rewrite it only when the user agrees.

## Keep the table importable by get_jobs

- Read [references/table-format.md](references/table-format.md) before building a first version and when checking a finished file. It holds the sheet names, the header rows, the 14 columns with their widths, and the wording of the salary, link and status cells.
- Keep every header keyword, because the「Excel 代投」page finds the columns by them, and put the `https://www.zhipin.com/job_detail/...` address in the link column as a real cell hyperlink whose visible text is the address. A `=HYPERLINK()` formula counts as no link.
- Start every status cell with `未投递`, and add one of the four review markers `经验超标`, `仅参考`, `需确认` or `需核实` on a second line for each row you flagged in the deduplicate step or that the user's criteria hold back, because the「Excel 代投」page pre-selects every other row. Keep the marker an inherited row already carries, leave a row that is only known from the search page at `未投递`, and spell the marker exactly: a wording such as `需先确认` is not recognised and the row would be pre-selected.
- Leave the upload and the start of the batch to the user in the web page.

## Write the greeting script for each row

- Write one greeting script per row in the greeting column, using only the candidate profile and the post's own requirements.
- Introduce the user only as a product manager with projects and research, and use the HR framing rules the user has already set, which live in memory and in the current table.
- Never name the user's current employer in a greeting script, and never write that the user lacks experience in a direction or wants to move toward a direction unless the user has explicitly approved that wording.
- Never put an expected salary figure in a first greeting, and never claim research or experience the resume and the verified documents do not support.
- Keep each script to two or three short sentences that name one matching project and one matching research item, then close by asking to learn more about the post.

## Update the records and deliver

- Append the new posts to the seen list markdown with the same numbering, and append a check log entry with the date, the keywords tried, the count checked, the count already known, the count newly added and any login wall or title link mismatch you observed.
- get_jobs does not write results back into the file. When the user says a batch was run, set the status of the rows the page reports as `已投递` to `已投递` in the next version and leave every other row as it is, because a row that still reads `未投递` is pre-selected again on the next upload.
- Save the new Excel file in the workspace folder, and keep the seen list there as well.
- Deliver the new file as an attachment or as a link to its path in the same message that says it is ready, and state the new total, the new number range, the top posts to contact first and the salary and verification limits.
- Say the previous version is superseded in that same message, and never send two versions as if both were current.
- Never apply to a post or message HR on the user's behalf, and say so when you hand the table over.

## Websites

- [BOSS Zhipin](https://www.zhipin.com/) for searching posts and opening job detail pages. Carry the keyword set, the city scope and the seen list into the browser task, and verify each new post's company, title and link there.

## Alternatives for better results

- Ask the user to log in to BOSS when the login wall blocks several runs in a row, because login restores full job descriptions, real salaries and publish dates.
- Offer a separate short apply pack document built from the same table when the user wants copy ready cards instead of working from the spreadsheet.
