
const { PrismaClient } = require('@prisma/client')
const prisma = new PrismaClient()
const bcrypt = require('bcrypt')
async function main(){
  await prisma.user.upsert({ where:{ email:'info@healthytouch.org' }, update:{ role:'ADMIN' }, create:{ email:'info@healthytouch.org', password: await bcrypt.hash('P455ward',10), role:'ADMIN' } })
  await prisma.user.upsert({ where:{ email:'test@example.com' }, update:{}, create:{ email:'test@example.com', password: await bcrypt.hash('test123',10), role:'USER' } })
  console.log('Seeded admin & test user')
}
main().then(()=>prisma.$disconnect())
