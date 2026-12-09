import serverless from "serverless-http";
import { createSellerApp } from "./app.js";

const app = createSellerApp({
  payTo: process.env.SELLER_PAY_TO as `0x${string}`,
  facilitatorUrl: process.env.FACILITATOR_URL,
});

export const handler = serverless(app);
