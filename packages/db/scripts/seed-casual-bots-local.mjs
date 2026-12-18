import { PrismaClient } from "@prisma/client";

const database = new URL(process.env.DATABASE_URL || "postgresql://invalid/");
if (
  process.env.NODE_ENV === "production"
  || process.env.DOMINO_ALLOW_LOCAL_BOT_SEED !== "true"
  || !["localhost", "127.0.0.1", "[::1]"].includes(database.hostname)
  || !/^\/domino_casual_qa(?:_[a-z0-9_]+)?$/.test(database.pathname)
  || [...new Set(database.searchParams.keys())].some(key => key !== "schema")
  || (database.searchParams.has("schema") && database.searchParams.get("schema") !== "public")
) {
  console.error("Refusing to seed: use an explicitly opted-in, disposable loopback database named domino_casual_qa.");
  process.exit(1);
}

const profiles = [
  { id: "casual-aylin", displayName: "Aylin" },
  { id: "casual-deniz", displayName: "Dəniz" },
  { id: "casual-kamran", displayName: "Kamran" }
].map(profile => ({ ...profile, isBot: true }));

const prisma = new PrismaClient();
try {
  const result = await prisma.casualBotProfile.createMany({ data: profiles, skipDuplicates: true });
  console.log(`Casual bot profiles inserted: ${result.count}`);
} finally {
  await prisma.$disconnect();
}
