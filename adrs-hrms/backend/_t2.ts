import { PrismaClient } from '@prisma/client';
import { signAccess } from './src/auth.ts';
const p = new PrismaClient();
const user = await p.user.findFirst({where:{role:'SUPER_ADMIN'},select:{id:true,email:true,role:true,employeeId:true,clientId:true}});
const token = signAccess(user);
const r = await fetch('http://localhost:4000/api/v1/payroll/payslips/cmxd1qcmx00l3uyiksg7e6igq/pdf', {headers:{authorization:'Bearer '+token}});
console.log(r.status, r.headers.get('content-type'), r.headers.get('content-disposition'));
const b = Buffer.from(await r.arrayBuffer());
console.log('bytes', b.length, 'head', b.slice(0,5).toString());
await p.\();

process.exit(0);
