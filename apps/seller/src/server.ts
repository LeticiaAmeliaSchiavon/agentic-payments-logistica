import { createSellerApp } from "./app.js";

const payTo = process.env.SELLER_PAY_TO as `0x${string}` | undefined;
if (!payTo || !/^0x[0-9a-fA-F]{40}$/.test(payTo)) {
  console.error("Defina SELLER_PAY_TO com o endereço público que recebe os pagamentos.");
  process.exit(1);
}

const port = Number(process.env.PORT ?? 4021);
createSellerApp({ payTo, facilitatorUrl: process.env.FACILITATOR_URL }).listen(port, () =>
  console.log(`Seller ouvindo em http://localhost:${port} (recebedor ${payTo})`),
);
