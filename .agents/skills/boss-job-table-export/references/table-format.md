# Table format

`岗位清单` is the sheet get_jobs ends up reading, through `BossExcelBatchService`. The layout below is the one the latest version uses. Copy the previous version whenever one exists. Use this file to build a first version and to check a finished file.

## File and sheets

- File name: `<city>-boss-jobs-<YYYY-MM-DD>-v<version>-<total>jobs.xlsx`, for example `suzhou-boss-jobs-2026-12-08-v1-15jobs.xlsx`.
- Sheets, in this order. Keep `岗位清单` first, because get_jobs takes the first sheet whose header row carries its keywords, whatever the sheet is called.
  - `岗位清单`, the job list.
  - `文档与岗位对照`, which document, research item and resume project supports which posts. Its document list has the columns 文档, 真实内容, 关键证据 / 方法, 能证明什么 and 状态, and its later sections map research items and resume projects to posts, and posts back to the materials that support them.
  - `筛选条件与沟通口径`, a title row, a blank row, then one label per row, covering the candidate, the current role, the core projects, the skills, the search scope, the experience requirement, the priority order, the salary target, the HR communication rules, the research documents, the general greeting, the data source with its date, and how the JD links are opened.
- get_jobs reads only `岗位清单`. The other two sheets are the record of the criteria and travel with every version.

## 岗位清单

- Row 1, merged across A:N: the title, with the city, the preferred direction, the date, the version and the total.
- Row 2, merged across A:N: the candidate profile, with the scope, the experience range and the expected salary.
- Row 3, merged across A:N: the important note, with the salary caveat, the result of the daily check, what counts as new, the ordering rule and the flagged posts.
- Row 4: the column headers, with the filter on this row.
- Row 5 onward: one numbered row per post, with the pane frozen at A5.
- After a blank row: a `统计：` footer with the totals, the number ranges and the exclusions, then a `使用建议：` footer with the posts to contact first. Each footer starts with its label, so its 序号 cell is not a number and get_jobs skips it.

| Column | Width | Header | Cell content |
| :-- | --: | :-- | :-- |
| A | 6 | 序号 | A whole number, stored as a number, that is never reused |
| B | 12 | 优先级 | A short label such as `优先`, `主推`, `次选` or `需留意`, or the experience band with `方向贴` or `仅参考` |
| C | 16 | 公司 | |
| D | 20 | 岗位名称 | The newer rows also hyperlink it to the job detail page |
| E | 12 | 区域 | |
| F | 11 | 经验要求 | |
| G | 10 | 学历要求 | |
| H | 16 | 薪资（BOSS显示） | `未核实` and `需登录确认` on two lines when not logged in |
| I | 16 | 匹配方向 | |
| J | 38 | 匹配点 / 你的优势 | |
| K | 30 | 风险 / 不足 | |
| L | 48 | 岗位 JD 直达链接（点击打开） | A real cell hyperlink to `https://www.zhipin.com/job_detail/...`, with the address as its visible text. Without one, `暂无直达链接 — 登录 BOSS 按公司名+岗位名搜索查看` |
| M | 52 | 打招呼话术（可直接复制） | |
| N | 12 | 状态 | `未投递`, plus a review marker on a second line |

Styling carried by the existing versions: Calibri throughout, a 16 point bold title in `1F4E79`, a 10 point header row in bold white on `1F4E79`, 9 point wrapped data cells with thin borders and a 92 point row height, links in `0563C1` and underlined.

## What get_jobs reads

The「Excel 代投」page accepts `.xlsx` and `.xls`, takes at most 500 numbered rows in one upload, and parses `岗位清单` on the machine that runs get_jobs. Nothing reaches BOSS until the user confirms the selection and starts the batch. The 500 count every numbered row, sent and marked ones included, so they cap the cumulative list, and an upload above the cap is rejected as a whole. Tell the user when the total is getting close, instead of splitting or renumbering the list yourself.

It finds the sheet by a header row within its first 30 rows that contains 序号, 公司, 岗位名称 and 打招呼话术, then recognises the remaining columns by keyword. Spaces, brackets and punctuation in a header are ignored, so a header only has to keep its keyword:

| Header contains | Column |
| :-- | :-- |
| 序号 | number |
| 优先级 | priority |
| 公司 | company |
| 岗位名称 | title |
| 区域 | district |
| 经验要求 | experience |
| 学历要求 | education |
| 薪资 and BOSS | salary |
| 匹配点 | fit and strengths |
| 风险 or 不足 | risk and gaps |
| 岗位JD直达链接 | job detail link |
| 打招呼话术 | greeting script |
| exactly 状态 | status |

`匹配方向` stays in the table and is not imported. A status header with any other wording is not recognised, and every row then counts as not `未投递`.

A row is pre-selected for the batch only when all of these hold:

- The link cell has a real hyperlink to an `https://www.zhipin.com/job_detail/...` address, or shows that address as plain text. A `=HYPERLINK()` formula counts as no link, and so does any other scheme, host or path.
- The greeting script is not empty.
- The status starts with `未投递`.
- The status contains none of the review markers `经验超标`, `仅参考`, `需确认` and `需核实`.

So the status cell has `未投递` on its first line and, for every row that must not run unattended, one of those four markers on its second line, spelled exactly: `未投递` plus a line break plus `经验超标`, `仅参考`, `需确认学历`, `需核实JD` and so on. A wording such as `需先确认` matches none of the four, and the row would be pre-selected.

The stored hyperlink wins over the visible text. When you correct the address in a link cell, replace the hyperlink as well, because get_jobs would otherwise open the old job.

Further facts about the same rules:

- A row whose status does not start with `未投递`, or whose greeting script is empty, is never selected again, not even by hand.
- A row with no valid link lands in the「需确认」list and still needs a manual search on BOSS, which is why the table marks it for login review.
- A row with a review marker can be added to a batch by hand, after the user turns on「允许选择“需人工确认”行」.
- The batch runs the selected rows in sheet order at a fixed pace, so the 优先级 column guides the user's choice and not the batch. It also follows the Boss page settings, and sends the image resume together with the greeting when that setting is on.
