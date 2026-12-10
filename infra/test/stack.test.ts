import { describe, expect, it } from "vitest";
import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { AgenticPaymentsStack } from "../lib/agentic-payments-stack.js";

const app = new App({ context: { "aws:cdk:bundling-stacks": [] } });
const stack = new AgenticPaymentsStack(app, "T", {
  env: { account: "123456789012", region: "us-east-1" },
  sellerPayTo: "0x000000000000000000000000000000000000dEaD",
});
const t = Template.fromStack(stack);

describe("infra", () => {
  it("chave KMS secp256k1 de assinatura com Deny de Sign fora da PaymentRole", () => {
    t.hasResourceProperties("AWS::KMS::Key", {
      KeySpec: "ECC_SECG_P256K1",
      KeyUsage: "SIGN_VERIFY",
      KeyPolicy: { Statement: Match.arrayWith([Match.objectLike({ Sid: "DenySignExceptPaymentRole", Effect: "Deny", Action: "kms:Sign" })]) },
    });
  });

  it("Cognito sem cadastro público", () => {
    t.hasResourceProperties("AWS::Cognito::UserPool", { AdminCreateUserConfig: { AllowAdminCreateUserOnly: true } });
  });

  it("rotas do buyer com autorizador JWT; seller e site sem autorizador", () => {
    const rotas = t.findResources("AWS::ApiGatewayV2::Route");
    const buyer = Object.values(rotas).filter((r: any) => /tasks|config/.test(r.Properties.RouteKey));
    expect(buyer.length).toBe(3);
    for (const r of buyer) expect((r as any).Properties.AuthorizationType).toBe("JWT");
    // $default: SellerApi (x402, sem Cognito) e WebApi (página pública)
    const publicas = Object.values(rotas).filter((r: any) => r.Properties.RouteKey === "$default");
    expect(publicas.length).toBe(2);
    for (const r of publicas) expect((r as any).Properties.AuthorizationType ?? "NONE").toBe("NONE");
  });

  it("worker sem nova tentativa automática (evita compra repetida)", () => {
    t.hasResourceProperties("AWS::Lambda::EventInvokeConfig", { MaximumRetryAttempts: 0 });
  });

  it("só o worker tem kms:Sign", () => {
    const pols = t.findResources("AWS::IAM::Policy");
    const comSign = Object.entries(pols).filter(([, p]: any) => JSON.stringify(p.Properties.PolicyDocument).includes("kms:Sign"));
    expect(comSign).toHaveLength(1);
    expect(JSON.stringify(comSign[0][1])).toMatch(/PaymentRole/);
  });

  it("não usa CloudFront (bloqueado por SCP na conta do curso)", () => {
    for (const tipo of ["AWS::CloudFront::Distribution", "AWS::CloudFront::OriginAccessControl", "AWS::CloudFront::CloudFrontOriginAccessIdentity"])
      expect(Object.keys(t.findResources(tipo))).toHaveLength(0);
  });
});

describe("infra com facilitador CDP", () => {
  const app2 = new App({ context: { "aws:cdk:bundling-stacks": [] } });
  const t2 = Template.fromStack(
    new AgenticPaymentsStack(app2, "T2", {
      env: { account: "123456789012", region: "us-east-1" },
      sellerPayTo: "0x000000000000000000000000000000000000dEaD",
      cdpSecretName: "x402/cdp-api-key",
    }),
  );
  it("só o seller pode ler o segredo CDP", () => {
    const pols = Object.values(t2.findResources("AWS::IAM::Policy")).filter((p: any) =>
      JSON.stringify(p.Properties.PolicyDocument).includes("secretsmanager:GetSecretValue"),
    );
    expect(pols).toHaveLength(1);
    expect(JSON.stringify(pols[0])).toMatch(/SellerFn/);
    expect(JSON.stringify(pols[0])).toMatch(/x402\/cdp-api-key/);
  });
});
