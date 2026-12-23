import { seed } from "./import";
import { db } from "./index";
try {
  console.log(await seed());
} finally {
  await db.$disconnect();
}
