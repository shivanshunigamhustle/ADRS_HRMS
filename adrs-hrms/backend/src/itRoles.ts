import { prisma } from './core.js';

export const IT_DEPARTMENTS = [
  'Engineering', 'Quality Assurance', 'DevOps & Infrastructure', 'Data & AI', 'Product & Design', 'Information Security', 'IT Support',
  'Human Resources', 'Finance & Accounts', 'Sales & Business Development', 'Operations',
];

// [designation, grade]  — grades: T trainee, E engineer ladder, M management
export const IT_DESIGNATIONS: [string, string][] = [
  ['Intern / Trainee Engineer', 'T1'], ['Associate Software Engineer', 'E1'], ['Software Engineer', 'E2'], ['Senior Software Engineer', 'E3'], ['Lead Engineer', 'E4'], ['Principal Engineer', 'E5'], ['Technical Architect', 'E5'],
  ['Frontend Developer', 'E2'], ['Backend Developer', 'E2'], ['Full Stack Developer', 'E2'], ['Mobile App Developer', 'E2'],
  ['QA Engineer', 'E2'], ['Senior QA Engineer', 'E3'], ['SDET / Automation Engineer', 'E3'], ['QA Lead', 'E4'],
  ['DevOps Engineer', 'E2'], ['Cloud Engineer', 'E3'], ['Site Reliability Engineer', 'E3'], ['Systems / Network Administrator', 'E2'],
  ['Data Engineer', 'E2'], ['Data Scientist', 'E3'], ['Machine Learning Engineer', 'E3'], ['BI / Data Analyst', 'E2'],
  ['Security Engineer', 'E3'], ['UI/UX Designer', 'E2'], ['Technical Support Engineer', 'E1'], ['IT Support Executive', 'E1'],
  ['Business Analyst', 'E3'], ['Scrum Master', 'E3'], ['Product Manager', 'M1'], ['Project Manager', 'M1'], ['Team Lead', 'M1'],
  ['Engineering Manager', 'M2'], ['Delivery Manager', 'M2'], ['Director of Engineering', 'M3'], ['CTO', 'M4'], ['CEO / Managing Director', 'M4'],
  ['HR Head', 'M2'], ['HR Executive', 'E3'], ['Talent Acquisition Specialist', 'E3'], ['Payroll Executive', 'E3'], ['Finance Head', 'M2'], ['Accountant', 'E2'],
  ['Business Development Executive', 'E2'], ['Account Manager', 'M1'], ['Office / Admin Executive', 'E1'],
];

/** Idempotent: adds only what is missing, never touches what you already created. */
export async function seedItRoles() {
  let d = 0, g = 0;
  const [deps, desigs] = await Promise.all([prisma.department.findMany(), prisma.designation.findMany()]);
  for (const name of IT_DEPARTMENTS) if (!deps.some((x) => x.name.toLowerCase() === name.toLowerCase())) { await prisma.department.create({ data: { name } }); d++; }
  for (const [name, grade] of IT_DESIGNATIONS) if (!desigs.some((x) => x.name.toLowerCase() === name.toLowerCase())) { await prisma.designation.create({ data: { name, grade } }); g++; }
  return { departmentsAdded: d, designationsAdded: g };
}
