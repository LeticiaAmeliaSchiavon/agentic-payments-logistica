import { describe, expect, it } from "vitest";
import request from "supertest";
import { decodePaymentRequiredHeader } from "@x402/core/http";
import { createSellerApp } from "../src/app.js";
import { createFakeFacilitator } from "../../../test-utils/fake-facilitator.js";

const PAY_TO = "0x1111111111111111111111111111111111111111" as const;
const app = createSellerApp({ payTo: PAY_TO, facilitator: createFakeFacilitator() });

const corpo = { origem: "SP", destino: "RJ", pesoKg: 5, volumeM3: 0.01 };

describe("seller", () => {
  it("publica o catálogo gratuitamente", async () => {
    const r = await request(app).get("/catalogo");
    expect(r.status).toBe(200);
    expect(r.body.ofertas).toHaveLength(3);
    expect(r.body.tabelaPublicaEconomica.length).toBeGreaterThan(0);
  });

  it.each([
    ["post", "/rede-economica/cotacoes", "10000"],
    ["post", "/rede-expressa/cotacoes", "30000"],
    ["get", "/historico/pontualidade?origem=SP&destino=RJ", "20000"],
  ] as const)("%s %s responde 402 com o preço fixo", async (metodo, rota, valorAtomico) => {
    const r = metodo === "post" ? await request(app).post(rota).send(corpo) : await request(app).get(rota);
    expect(r.status).toBe(402);
    const header = r.headers["payment-required"];
    expect(header).toBeTruthy();
    const pr = decodePaymentRequiredHeader(header);
    expect(pr.x402Version).toBe(2);
    expect(pr.accepts[0]).toMatchObject({ scheme: "exact", network: "eip155:84532", amount: valorAtomico });
    expect(pr.accepts[0].payTo.toLowerCase()).toBe(PAY_TO);
  });
});
