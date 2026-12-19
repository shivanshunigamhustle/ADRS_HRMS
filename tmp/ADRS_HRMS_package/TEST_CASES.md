# ADRS HRMS — Live Test Cases (manual, human-run)

Run these in a browser at http://localhost:5173 with both servers running (`npm run dev:api`, `npm run dev:web`).
Mark each case **Pass / Fail** and note anything odd. Use two browser profiles (or a normal + a private window) so you can be
signed in as two people at once for approval tests.

## 0. Prepare test people (do this once, ~10 minutes)

Sign in as **Super Admin** (your registered account) and create these people. For each, the screen shows a **temporary password once** —
copy it. On their first sign-in they must set a new password (rule: 8+ chars, upper, lower, digit, special).

| Step | Where | Create | Role | Reports to (L1) |
|---|---|---|---|---|
| a | Organisation setup | Departments: `Engineering`, `Human Resources`, `Finance` · Designations: `Manager`, `Team Lead`, `Engineer`, `HR Head` | – | – |
| b | Employees → Onboard | **HR Head** (`hr.head@test.com`) | HR Head | – |
| c | Sign in as HR Head, Employees → Onboard | **Finance** (`fin@test.com`) | Finance Head | – |
| d | same | **Payroll** (`payroll@test.com`) | Payroll Executive | HR Head |
| e | same | **Manager** (`mgr@test.com`) | Employee | HR Head |
| f | same | **Team Lead** (`tl@test.com`) | Employee | Manager |
| g | same | **Alice** (`alice@test.com`) and **Bob** (`bob@test.com`) | Employee | Team Lead |
| h | HR Head → Teams | Team `Platform` with lead = Team Lead, add Alice + Bob | – | – |
| i | HR Head → Clients → Add client `Acme`, Add contract (start in past, end in future, auto-approve 7 days), Add portal user `client@test.com` (Approver), Allocate Alice to Acme (100%, bill rate 1500) | – | – |
| j | HR Head → Payroll → Salary structures | Set CTC for everyone you want paid (e.g. Alice 900000, Bob 700000, TL 1500000, Manager 2400000, HR Head 1800000, Payroll 600000, Finance 1500000) | – | – |

Chain you just built: **Alice/Bob → Team Lead (L1) → Manager (L2) → HR Head (L3/HR)**.

---

## 1. Registration & sign-in

| ID | Steps | Expected |
|---|---|---|
| AUTH-01 | Fresh database → open the site | One-time **Set up** form: company name, email, password, confirm password |
| AUTH-02 | Enter mismatching passwords | "Passwords do not match" |
| AUTH-03 | Enter password `abc` | Error naming the missing rule (length/upper/digit/special) |
| AUTH-04 | Register with valid details | Lands on dashboard as Super Admin; setup screen never shows again |
| AUTH-05 | Sign out → sign in with correct credentials | Dashboard opens |
| AUTH-06 | Sign in with wrong password | "Invalid credentials" (no hint which part) |
| AUTH-07 | Enter a wrong password 5 times | "Account locked… try again later" (15 min); Super Admin can unlock in Users & roles |
| AUTH-08 | New user's first sign-in with temp password | Forced "Set a new password" dialog; cannot use the app until done |
| AUTH-09 | Open a protected URL (e.g. `/payroll`) while signed out | Redirected to sign-in |
| AUTH-10 | Leave the app idle 30 min (or clear session storage) | Signed out automatically |
| AUTH-11 | Click the theme (moon/sun) button; refresh | Theme switches and is remembered; logos swap light/dark correctly |
| AUTH-12 | Resize to phone width | Sidebar becomes a ☰ menu; tables scroll sideways; no clipped content |

## 2. Users, roles & access (Super Admin / HR Head)

| ID | Steps | Expected |
|---|---|---|
| USR-01 | Super Admin → Users & roles → Add user → role **Super Admin** | Created; temp password shown (and emailed if SMTP set) |
| USR-02 | Repeat until 10 Super Admins exist, then try an 11th | "At most 10 people can have Super Admin access" |
| USR-03 | Deactivate one Super Admin, add another | Allowed (a seat was freed) |
| USR-04 | As HR Head open Users & roles | Can add HR Exec/Recruiter/Payroll/Finance/IT/Management users; **no Super Admin** option |
| USR-05 | As HR Head try to deactivate / reset a Super Admin | Refused: "Only the Super Admin can manage the Super Admin account" |
| USR-06 | As HR Exec try to onboard someone as Finance | Refused (only HR Head grants privileged roles) |
| USR-07 | Change another user's role from Users & roles | Role updates; the user sees new menu after re-login |
| USR-08 | Try to change your own role | Refused |
| USR-09 | Reset a user's password | New temp password shown once; user must change at next login |
| USR-10 | Deactivate a user, then they try to sign in | "Invalid credentials or inactive account" |
| USR-11 | Email settings → Gmail + App Password → Verify & save → Send test e-mail | Badge Active; test mail arrives (optional feature) |
| USR-12 | Create a user while e-mail is on | Credentials mail reaches the user; dialog says "also e-mailed" |

## 3. Menu & role visibility

| ID | Role | Expected menu / access |
|---|---|---|
| ACC-01 | Super Admin | Dashboard, Approvals, all HR items, all Admin items (Users, Org, Approval matrix, Policies, Audit, Email settings, Health); **no** My Work/My Pay (no employee profile) |
| ACC-02 | HR Head | My Work/My Pay/Me **plus** HR group, Users, Policies, Approval matrix, Audit (HR actions only) |
| ACC-03 | Payroll | Payroll, Employees, Attendance admin; **cannot** open Users/Email settings |
| ACC-04 | Finance | Payroll (runs only), Clients, Exit; no Variable inputs/Loans tabs |
| ACC-05 | Team Lead / Manager | My Work + **Approvals** + **My team**; no HR group |
| ACC-06 | Plain employee | Only My Work, My Pay, Me, Company; no Approvals menu |
| ACC-07 | Client | Only Client menu + Announcements + Helpdesk |
| ACC-08 | Employee types `/users`, `/payroll`, `/audit` in the URL | Redirected to dashboard (and API returns 403 if called directly) |
| ACC-09 | Collapse/expand sidebar groups; reload | Choices remembered; current page's group stays open |

## 4. Organisation, employees & documents

| ID | Steps | Expected |
|---|---|---|
| EMP-01 | Super Admin → Organisation setup → add department / designation / holiday | Appear in lists and in dropdowns elsewhere |
| EMP-02 | Employees → Onboard with valid data | Employee ID `ADRS-0001…` assigned; temp password shown; leave balances + 5 onboarding tasks auto-created |
| EMP-03 | Onboard with an email already used | "A user with this email already exists" |
| EMP-04 | Enter PAN `ABC123` | "Invalid PAN format" (valid: `ABCDE1234F`) |
| EMP-05 | Enter Aadhaar `123456789012` | "Invalid Aadhaar number" (checksum) |
| EMP-06 | Enter mobile `12345` | "Invalid mobile number" |
| EMP-07 | Enter IFSC `abc` | "Invalid IFSC format" (valid: `HDFC0001234`) |
| EMP-08 | Open an employee with PAN/Aadhaar/bank saved | Values appear **masked** (`XXXXX1234`) |
| EMP-09 | As the employee: My profile → "show" on PAN → give a reason | Full value revealed; entry appears in Audit logs (`SENSITIVE_REVEAL`) |
| EMP-10 | HR edits an employee; leave masked fields untouched; save | Stored values are **not** overwritten by the masked text |
| EMP-11 | As employee edit phone/address/emergency contact | Saves immediately |
| EMP-12 | As employee: Request sensitive change (bank account) | Goes to HR Head's Approvals; after approval, profile updates; lifecycle log records it |
| EMP-13 | Upload a PDF (≤5 MB) to documents | Listed with version 1; HR can Verify; download works |
| EMP-14 | Upload an `.exe` or a file >5 MB | Rejected |
| EMP-15 | Upload same document type again | Version increments |
| EMP-16 | Directory → search by name/skill; Org chart tab | Matches shown; chart follows reporting lines |
| EMP-17 | Employees search box | Filters the table live |

## 5. Teams & hierarchy

| ID | Steps | Expected |
|---|---|---|
| TEAM-01 | Teams → Create team with lead | Team card shows lead |
| TEAM-02 | Add Alice as member | Alice's L1 (Reports to) becomes the Team Lead; Alice gets a notification |
| TEAM-03 | Change team lead | All primary members' L1 updates; their approval chains follow |
| TEAM-04 | Remove a member | Member disappears from team |
| TEAM-05 | As Team Lead open My team | Team today status, leave calendar, teams list |
| TEAM-06 | Employee → Approvals → "My approval chain" (Profile page) | Shows L1, L2 matching the hierarchy |

## 6. Attendance (check-in / check-out)

| ID | Steps | Expected |
|---|---|---|
| ATT-01 | Alice → Today → pick Office → **Check in** | "Present", in-time shown; clock keeps running |
| ATT-02 | Click check-in again (refresh first) | Shows already checked in; API says "already checked in today" |
| ATT-03 | Check out | Day complete with hours total |
| ATT-04 | Check out before check-in | Refused ("Check in first") |
| ATT-05 | Check in on a weekly-off / holiday | Notice that today is a weekly off, but check-in still allowed |
| ATT-06 | Attendance page | Calendar colours: Present green, Leave blue, Holiday/Weekly-off grey, Not marked red |
| ATT-07 | Click a red (Not marked) past day → Regularise with reason | Request created → appears in Team Lead's Approvals |
| ATT-08 | Team Lead approves | Day turns Present ("reg.") in Alice's calendar |
| ATT-09 | Make a 4th regularisation in one month, or one older than 7 days | Message that it routes **L1 → L2** |
| ATT-10 | Regularise a future/today date | Refused |
| ATT-11 | Regularise a date that already has an open request | Refused |
| ATT-12 | WFH request (From/To/Reason) | L1 approval; exceeding monthly WFH limit (default 4 days) is refused |
| ATT-13 | HR → Attendance admin → Daily register for a date | All employees with status, times, source |
| ATT-14 | HR Exec → Manual correction | Day marked Present with reason; employee notified; audited |
| ATT-15 | HR Head → Month closure → pick month → **Lock** | Pending-items warning if any; lock succeeds (or with confirm) |
| ATT-16 | After lock: employee tries to check in for that month/regularise | Refused: month is locked |
| ATT-17 | HR Exec tries to lock | Not allowed (HR Head / Super Admin only) |
| ATT-18 | HR Head → Unlock with reason | Unlocked; blocked if payroll for that month already finalised |

## 7. Leave

| ID | Steps | Expected |
|---|---|---|
| LV-01 | Leave page | Balances per type (CL 12, SL 8, EL 15, pro-rated for new joiners) |
| LV-02 | Apply 1 day CL | Routed to **L1 only** (≤2 days) |
| LV-03 | Apply 4 days | **L1 → L2** |
| LV-04 | Apply 6+ working days | **L1 → L2 → HR** |
| LV-05 | Include a Saturday/Sunday/holiday in the range | Those days are not counted |
| LV-06 | Choose only weekend/holiday dates | "All dates are holidays or weekly offs" |
| LV-07 | Apply overlapping with existing leave | "Already have leave overlapping" |
| LV-08 | Apply more days than balance | Refused unless "convert to Leave Without Pay" is ticked; then filed as LWP |
| LV-09 | Half-day on one date | 0.5 day; half-day over a date range is refused |
| LV-10 | Team Lead approves L1, Manager approves L2 | Status Approved; balance reduced; ledger shows debit |
| LV-11 | Reject with no comment | "Comments required" |
| LV-12 | Reject with comment | Employee notified; balance unchanged |
| LV-13 | Cancel a pending leave | Request cancelled |
| LV-14 | Cancel an approved future leave | Balance restored; ledger shows credit |
| LV-15 | Cancel leave that already started | Refused |
| LV-16 | In the approver's card for a leave | Shows team-capacity note (who else is off) |
| LV-17 | **Team Lead applies for leave** | Skips themself → goes to Manager (L2) |
| LV-18 | HR → Leave admin → Adjust balance (+2 CL) | Balance and ledger update with reason |
| LV-19 | HR Head → add holiday; delete holiday | Calendar updates; leave counting respects it |
| LV-20 | Leave admin → Add leave type | New type selectable |

## 8. Approval engine

| ID | Steps | Expected |
|---|---|---|
| APR-01 | Approver opens Approvals → Inbox | Pending requests with chain shown (L1 → L2 → HR) and due time |
| APR-02 | Return a request with a comment | Requester notified; status Returned |
| APR-03 | Open "My decisions" | Your past actions with comments |
| APR-04 | Requester → My requests → Cancel a pending one | Cancelled |
| APR-05 | Team Lead → Delegation → delegate to another person for today–tomorrow | Delegate also sees the Team Lead's items; delegate can approve |
| APR-06 | Try approving your own request (API/URL) | Forbidden |
| APR-07 | Super Admin → Approvals → All requests → Override ✔/✖ without reason | Refused; with reason → decision applied and logged |
| APR-08 | Super Admin → System health → "Run SLA escalation now" | Overdue steps (>48 h) escalate to next level; requester notified |
| APR-09 | Admin → Approval matrix → edit a rule (e.g. leave ≤2 days chain `L1,L2`) | New leave requests follow new chain |
| APR-10 | Disable a rule | Requests of that type fall back to default `L1` |

## 9. Tasks & daily work log

| ID | Steps | Expected |
|---|---|---|
| TSK-01 | Team Lead → Tasks → New task → assign to Alice (due, est. hours) | Alice notified; appears in her Board |
| TSK-02 | Employee (no reports) opens Tasks | No "New task" button |
| TSK-03 | Assign >40 h of open work to one person | Overload warning |
| TSK-04 | Alice → open task → In Progress → Blocked (no comment) | Asks for comment; with comment → TL notified |
| TSK-05 | Alice → In Review | TL notified; Alice cannot mark Completed herself |
| TSK-06 | TL → Completed / Reopened (needs comment) | Status and activity history update |
| TSK-07 | Alice → Request extension | TL notified |
| TSK-08 | Board/List toggle; "My team" tab for TL | Both views work; overdue dates in red |
| WL-01 | Alice → Today → Add entry (task, 4 h, ≥10 chars) | Saved as Draft |
| WL-02 | Description under 10 chars | "Describe the work (at least 10 characters)" |
| WL-03 | Add entries totalling >12 h in a day | Refused (daily limit) |
| WL-04 | Add entry for a day on approved leave / holiday | Refused |
| WL-05 | Add entry for a future date | Refused |
| WL-06 | Add entry older than 3 days | Accepted but "back-dated" → needs L1 → L2 approval |
| WL-07 | Submit for review | Status Submitted; TL notified; shows variance warning if hours differ from attendance by >1 h |
| WL-08 | TL → Approvals → Work logs → **Approve day** | Entries Approved/locked |
| WL-09 | TL → **Return** (no comment) | Refused; with comment → employee sees "Returned" + note, can edit and resubmit |
| WL-10 | Edit/delete an approved entry | Not allowed |
| WL-11 | TL → reopen an approved day (API) | Back to Returned |
| WL-12 | Employee → Work logs page | Grouped by day with totals and statuses |
| WL-13 | HR → Work-log oversight | Compliance table: days present vs logged, missing days |

## 10. Timesheets & client approval

| ID | Steps | Expected |
|---|---|---|
| TS-01 | Alice → Timesheets → Build weekly timesheet (a date in a week with approved logs) | Timesheet created per client (Acme + Internal) |
| TS-02 | Build for a week with no approved logs | Refused with explanation |
| TS-03 | Submit | Status Submitted; TL notified |
| TS-04 | TL → Approvals → Timesheets → Return (comment) | Alice can resubmit |
| TS-05 | TL approves an **Acme** timesheet | Status Pending client; client users notified |
| TS-06 | TL approves an **Internal** timesheet | Status Approved (ends) |
| TS-07 | Client → Timesheet approvals → open one | Shows dates/hours/work only — **no** TL notes, salary, personal data |
| TS-08 | Client rejects without remarks | Refused; with remarks → HR + employee notified |
| TS-09 | Client bulk-selects and approves | All become Approved |
| TS-10 | Leave a client timesheet untouched beyond contract auto-approve days | Auto-approved by the scheduled job |
| TS-11 | Finance → Clients → Invoices → Generate draft for the month | Draft with billable hours × bill rate |

## 11. Payroll (maker–checker)

Use the previous month. Everyone with a salary structure is included.

| ID | Steps | Expected |
|---|---|---|
| PAY-01 | Payroll → Salary structures → set CTC/revise | History keeps old revisions; breakup (basic/HRA/special) shown |
| PAY-02 | Fixed allowances larger than gross | Refused ("special allowance would be negative") |
| PAY-03 | Payroll Exec → New run (month) → Compute preview **before** locking attendance | "Lock attendance first" |
| PAY-04 | HR Head locks the month (Attendance admin) | Locked |
| PAY-05 | Compute preview | Payslips per employee; warnings listed (missing bank, big variance, negative net) |
| PAY-06 | Check an employee with Not-marked days | Paid days < days in month; LOP shown; salary reduced proportionally |
| PAY-07 | Check a mid-month joiner | Salary pro-rated from joining date |
| PAY-08 | Variable inputs → add incentive (+) and deduction | Preview re-run reflects them |
| PAY-09 | Loans → create advance with EMI | EMI deducted in preview; balance reduces after release |
| PAY-10 | Approved reimbursement exists | Added as non-taxable earning; marked Paid after release |
| PAY-11 | Verify statutory lines on a slip | PF 12% (capped at ₹15,000 wage), ESI only if gross ≤ ₹21,000, MP professional tax, TDS |
| PAY-12 | Payroll Exec clicks **Submit for approval** | Status Pending approval; HR Head notified |
| PAY-13 | **Payroll Exec tries Approve** | Refused (maker–checker) |
| PAY-14 | HR Head approves | Status Approved; Finance notified |
| PAY-15 | HR Head tries Finance approval | Refused (needs a different person with Finance role) |
| PAY-16 | Finance approves bank payout; downloads **Bank file** | CSV with beneficiary, A/c no., IFSC, amount |
| PAY-17 | Payroll Exec → Release payslips | Status Released; employees notified |
| PAY-18 | Employee → Payslips & tax | New month listed; View shows earnings/deductions with YTD |
| PAY-19 | Download PDF | Branded payslip: details, earnings, deductions, net pay in words, watermark, verification code |
| PAY-20 | Download PF / ESI / PT / TDS CSVs | Files download with correct rows |
| PAY-21 | Run a second payroll for the same month | "A run already exists" |
| PAY-22 | Employee opens another person's payslip URL | Not found / forbidden |
| PAY-23 | Tax summary + CTC breakup cards | Match payslips |

## 12. Claims, loans & recruitment

| ID | Steps | Expected |
|---|---|---|
| CLM-01 | Employee → Claims → New claim ₹3,200 | Routed L1 → HR (≤₹5,000) |
| CLM-02 | Claim above ₹5,000 | Routed L1 → L2 → HR → Finance |
| CLM-03 | Approve all levels | Claim Approved; paid with next payroll release |
| REC-01 | HR → Recruitment → New requisition | Listed under Requisitions |
| REC-02 | Add candidate; add another with same email | Second refused (duplicate) |
| REC-03 | Move APPLIED → SCREENING → INTERVIEW (Next) | Card moves between columns |
| REC-04 | HR Exec tries "Make offer" | Not shown / refused (HR Head only) |
| REC-05 | HR Head → Make offer with CTC | Candidate in OFFER column |
| REC-06 | Onboard candidate (date of joining, dept, manager) | Employee + login + leave balances + checklist + **salary structure from offer** created in one step |
| REC-07 | Reject a candidate | Moves to Rejected |

## 13. Clients & client portal

| ID | Steps | Expected |
|---|---|---|
| CLI-01 | HR Head → add client with invalid GSTIN | Refused; valid `23ABCDE1234F1Z5` accepted |
| CLI-02 | Add contract end before start | Refused |
| CLI-03 | Allocate an employee to 60% then another 60% | Second refused (cannot exceed 100%) |
| CLI-04 | Bench & skills tab, filter "React" | Only people with free capacity and that skill |
| CLI-05 | Add client portal user | Temp password shown; user signs in to the **client** portal |
| CLI-06 | Client Dashboard | Engagements, resources, pending timesheets, renewals within 60 days |
| CLI-07 | Client → Deployed resources | Name, role, skills only — **no** salary, PAN, phone, email, DOB |
| CLI-08 | Click Attendance for a resource | Day statuses only (no times/locations) |
| CLI-09 | Client → Resource requests → new/replacement/extension/release | Request visible to HR; HR can change status; client sees it |
| CLI-10 | Replacement for a resource not on their engagement | Refused |
| CLI-11 | Client → Feedback on a resource (1–5) | Saved |
| CLI-12 | Client Admin → Client users → add/deactivate user | Works; cannot deactivate self |
| CLI-13 | Client types `/employees`, `/payroll`, `/audit` | Redirected; API calls return 403 |
| CLI-14 | Client → Contracts & invoices | Own contracts/SLAs and invoices only |

## 14. Exit & full-and-final

| ID | Steps | Expected |
|---|---|---|
| EXT-01 | Bob → Resignation → Submit with reason | Case created; goes L1 → L2 → HR |
| EXT-02 | Approve at each level | Bob's status becomes **Notice**; clearance checklist appears; client (if allocated) notified |
| EXT-03 | Reject the resignation | Exit case removed |
| EXT-04 | HR → Exit & F&F → tick clearance items | When all done, status FNF_PENDING |
| EXT-05 | Record exit interview | Saved |
| EXT-06 | Payroll → Compute F&F | Final salary, leave encashment, gratuity (≥5 years), notice recovery, loan recovery, net |
| EXT-07 | Settle before clearance complete | Refused |
| EXT-08 | HR Head → Approve & settle | Settled; once last working day passes (scheduled job) employee becomes **Exited**, login disabled, allocations ended |

## 15. Helpdesk, announcements & notifications

| ID | Steps | Expected |
|---|---|---|
| HD-01 | Employee → Helpdesk → raise ticket (category Payroll, High) | Appears with SLA due time; HR notified |
| HD-02 | HR replies and marks Resolved | Employee notified; employee can Close |
| HD-03 | Raise **anonymous** grievance | HR sees "Anonymous" as raiser |
| HD-04 | Raise category **POSH** | Visible only to HR Head / Super Admin (HR Exec cannot see) |
| HD-05 | Client raises a ticket | Only client-relevant categories offered |
| HD-06 | IT category ticket | Visible to IT Admin |
| ANN-01 | HR → Announcements → New (audience All, "require read-and-accept") | Everyone notified; bell shows count |
| ANN-02 | Employee clicks "I have read and accept" | Ack count increases for HR |
| ANN-03 | Audience = Clients | Only client users see it |
| NOT-01 | Click the bell → click an item | Marked read and opens the related page; "Mark all read" works |

## 16. Reports, audit & settings

| ID | Steps | Expected |
|---|---|---|
| RPT-01 | Reports → open each of the 18 reports (pick a month where needed) | Table loads without error |
| RPT-02 | Export CSV | File downloads; action appears in Audit logs |
| RPT-03 | Payroll reports as IT Admin | Not listed |
| AUD-01 | Audit logs → filter "LOGIN" | Entries show user, IP, time; click row for before/after JSON |
| AUD-02 | Do a salary revision, role change, lock/unlock | Each appears with old/new values |
| AUD-03 | Security cards (failed logins, reveals, permission changes) | Counts match what you did |
| AUD-04 | HR Head opens Audit logs | Sees HR-related entries only |
| POL-01 | Admin → Policies → change "Regularisations per month" to 1; save | Applies to next regularisation; change is audited |
| POL-02 | Non-admin tries to edit policies | Fields disabled/403 |
| HLT-01 | System health | Status UP, latency, users, pending approvals |
| HLT-02 | Integrations table | Email shows Active/Not configured correctly |

## 17. Security spot checks (do these once)

| ID | Steps | Expected |
|---|---|---|
| SEC-01 | Alice opens Bob's profile by guessing the URL/ID in the API | 403 |
| SEC-02 | Alice calls `/payroll/structures/<bob id>` | 403 |
| SEC-03 | Client calls an employee API | 403 |
| SEC-04 | Download an employee document as a different employee | 403 |
| SEC-05 | View page source / network responses | No password hashes, no encrypted `enc:` values, no full PAN/Aadhaar/bank numbers |
| SEC-06 | Tamper token in session storage | Signed out ("Session expired") |
| SEC-07 | Type `<script>alert(1)</script>` in a task title/comment | Displayed as plain text; no popup |
| SEC-08 | Hit login 60 times quickly | Rate-limited |

---

## 18. IT-company features (roles, projects & sprints, skills, referrals)

| ID | Steps | Expected |
|---|---|---|
| IT-01 | Super Admin / HR Head → Organisation setup → **Add standard IT roles** | ~11 IT departments and ~45 designations added (Software Engineer, DevOps, QA, SDET, Data Scientist, SRE, Architect, UI/UX…); clicking again adds nothing; your own entries untouched |
| IT-02 | Onboard an employee | Designation/department dropdowns list the IT roles |
| IT-03 | Onboard a new joiner → check their Today/Onboarding list | IT-style checklist: laptop + e-mail, VPN/Git/Jira access, NDA & IP agreement, security training |
| IT-04 | Team Lead / manager → Projects → New project (client project **without** a client) | Refused; with client → created with code (e.g. `CHK`) |
| IT-05 | Plain employee opens Projects | Sees only projects they belong to; no "New project" button |
| IT-06 | Open a project → Team → Add member | Member notified; now sees the project |
| IT-07 | Sprints → New sprint (end before start) | Refused |
| IT-08 | Start Sprint 1, then try to start Sprint 2 | Refused: close the active sprint first |
| IT-09 | Add work items (Story / Bug / Task / Epic with story points) | They appear in Backlog; Bugs show a red tag |
| IT-10 | Backlog → "Add to sprint" | Item appears on the Sprint board column for its status |
| IT-11 | Complete one item, **Close** the sprint | Completed points counted; unfinished items return to Backlog automatically |
| IT-12 | Assign to a closed sprint | Refused |
| IT-13 | Tasks page → New task → choose Type, Story points, Project | Task shows type tag and project code |
| IT-14 | Skills & certs → Edit skills → add React (L5, 4y) and AWS (L3, 2y); Save | Saved; level shown as dots; skill list de-duplicates "react"/"React" |
| IT-15 | HR → Skills & certs → **Find people**: `React, AWS`, level ≥ 4 | Person with AWS level 3 is excluded; at level ≥ 3 included, showing free capacity % |
| IT-16 | Add a certification with an expiry date in the past | Shows **Expired**; within 60 days shows **Expiring soon** |
| IT-17 | HR verifies it; employee tries to delete it | Verify works; employee cannot delete a verified certificate |
| IT-18 | Referrals → Refer someone; refer the same email again | Second refused; HR/recruiters notified of the first |
| IT-19 | Recruiter changes referral status; HR Head sets bonus | Recruiter can change status but **not** bonus; referrer is notified |
| IT-20 | Reports → Project summary, Sprint velocity, Skill matrix, Certification expiry, Referrals | Each loads and exports CSV |
| IT-21 | Client user opens `/projects` | Not available (client panel has no access) |

### Automated checks already included
`npm test` (31 tests) covers payroll maths, masking, role isolation and maker–checker on a throwaway database. This checklist covers the
human-visible flows on top of that. If you want, these cases can also be turned into an automated browser test that clicks through them.
