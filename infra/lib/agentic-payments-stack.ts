import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import type { Construct } from "constructs";
import * as kms from "aws-cdk-lib/aws-kms";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import * as iam from "aws-cdk-lib/aws-iam";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as cognito from "aws-cdk-lib/aws-cognito";
import * as lambda from "aws-cdk-lib/aws-lambda";
import { NodejsFunction, OutputFormat, type NodejsFunctionProps } from "aws-cdk-lib/aws-lambda-nodejs";
import { CorsHttpMethod, HttpApi, HttpMethod } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import { HttpUserPoolAuthorizer } from "aws-cdk-lib/aws-apigatewayv2-authorizers";

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export interface AgenticPaymentsProps extends StackProps {
  /** Endereço público que recebe os pagamentos do seller. */
  sellerPayTo: string;
  /**
   * Nome do segredo no Secrets Manager com a chave da API CDP ({"id","privateKey"}).
   * Se informado, o seller usa o facilitador CDP da Coinbase; senão, o público x402.org.
   */
  cdpSecretName?: string;
  /** ARN de um principal (usuário/role SSO) que pode assumir a PaymentRole para usar a CLI. Opcional. */
  cliPrincipalArn?: string;
  bedrockModelId?: string;
  agentMode?: "rules" | "llm";
  facilitatorUrl?: string;
}

export class AgenticPaymentsStack extends Stack {
  constructor(scope: Construct, id: string, props: AgenticPaymentsProps) {
    super(scope, id, props);

    const comum: Partial<NodejsFunctionProps> = {
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 512,
      bundling: {
        minify: true,
        sourceMap: true,
        format: OutputFormat.ESM,
        mainFields: ["module", "main"],
        // Alguns pacotes ainda usam require(): o banner cria um require compatível em ESM.
        banner: "import{createRequire as __cr}from'module';const require=__cr(import.meta.url);",
      },
      depsLockFilePath: path.join(raiz, "package-lock.json"),
    };

    // ---------------- Seller (público, protegido por x402) ----------------
    const sellerFn = new NodejsFunction(this, "SellerFn", {
      ...comum,
      entry: path.join(raiz, "apps/seller/src/lambda.ts"),
      timeout: Duration.seconds(29),
      environment: {
        SELLER_PAY_TO: props.sellerPayTo,
        FACILITATOR_URL: props.facilitatorUrl ?? "https://x402.org/facilitator",
        ...(props.cdpSecretName ? { CDP_SECRET_NAME: props.cdpSecretName } : {}),
      },
    });
    if (props.cdpSecretName) {
      // Só a Lambda do seller lê a chave CDP. O segredo é criado à mão (fora do Git e do CDK).
      secretsmanager.Secret.fromSecretNameV2(this, "CdpApiKey", props.cdpSecretName).grantRead(sellerFn);
    }
    const sellerApi = new HttpApi(this, "SellerApi", {
      description: "Seller x402 (sem Cognito: qualquer cliente x402 consulta e paga)",
      corsPreflight: {
        allowOrigins: ["*"],
        allowMethods: [CorsHttpMethod.GET, CorsHttpMethod.POST],
        allowHeaders: ["content-type", "payment-signature", "x-payment"],
        exposeHeaders: ["payment-required", "payment-response", "x-payment-response"],
      },
      defaultIntegration: new HttpLambdaIntegration("SellerInt", sellerFn),
    });

    // ---------------- Dados das tarefas / ledger de orçamento ----------------
    const table = new dynamodb.Table(this, "Tasks", {
      partitionKey: { name: "pk", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "sk", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: RemovalPolicy.DESTROY,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
    });

    // ---------------- Carteira: chave KMS secp256k1 ----------------
    const paymentRole = new iam.Role(this, "PaymentRole", {
      description: "Única identidade autorizada a assinar pagamentos x402 com a chave do buyer",
      assumedBy: props.cliPrincipalArn
        ? new iam.CompositePrincipal(new iam.ServicePrincipal("lambda.amazonaws.com"), new iam.ArnPrincipal(props.cliPrincipalArn))
        : new iam.ServicePrincipal("lambda.amazonaws.com"),
      managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName("service-role/AWSLambdaBasicExecutionRole")],
    });

    const walletKey = new kms.Key(this, "BuyerWalletKey", {
      description: "Carteira do buyer x402 (Base Sepolia). Chave privada nunca sai do KMS.",
      keySpec: kms.KeySpec.ECC_SECG_P256K1,
      keyUsage: kms.KeyUsage.SIGN_VERIFY,
      alias: "alias/x402-buyer-wallet",
      removalPolicy: RemovalPolicy.RETAIN,
    });
    walletKey.grant(paymentRole, "kms:Sign", "kms:GetPublicKey");
    // Guard-rail na própria key policy: ninguém além da PaymentRole assina, nem admins via IAM.
    walletKey.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: "DenySignExceptPaymentRole",
        effect: iam.Effect.DENY,
        principals: [new iam.AnyPrincipal()],
        actions: ["kms:Sign"],
        resources: ["*"],
        conditions: { StringNotEquals: { "aws:PrincipalArn": paymentRole.roleArn } },
      }),
    );

    // ---------------- Cognito (somente convite) ----------------
    const userPool = new cognito.UserPool(this, "Users", {
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      userInvitation: {
        emailSubject: "Convite: agente x402 de logística",
        emailBody: "Usuário {username}, senha temporária {####}",
      },
      passwordPolicy: { minLength: 12 },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const userPoolClient = userPool.addClient("WebClient", {
      authFlows: { userPassword: true, userSrp: true },
      generateSecret: false,
      accessTokenValidity: Duration.hours(1),
      preventUserExistenceErrors: true,
    });

    // ---------------- Buyer: worker (assina) + API (autenticada) ----------------
    const buyerEnv = {
      SELLER_BASE_URL: sellerApi.apiEndpoint,
      SELLER_PAY_TO: props.sellerPayTo,
      TASKS_TABLE: table.tableName,
      BUDGET_DEFAULT_USDC: "0.05",
      BUDGET_MAX_USDC: "0.10",
      AGENT_MODE: props.agentMode ?? "llm",
      BEDROCK_MODEL_ID: props.bedrockModelId ?? "us.anthropic.claude-haiku-4-5-20251001-v1:0",
    };

    const workerFn = new NodejsFunction(this, "BuyerWorkerFn", {
      ...comum,
      entry: path.join(raiz, "apps/buyer/src/handlers/worker-lambda.ts"),
      role: paymentRole,
      timeout: Duration.minutes(2),
      // Sem nova tentativa automática da invocação assíncrona: uma tarefa que falhou
      // não deve comprar de novo. (A execução também é idempotente via ledger.iniciar.)
      retryAttempts: 0,
      environment: { ...buyerEnv, KMS_KEY_ID: walletKey.keyId },
    });
    table.grantReadWriteData(workerFn);
    workerFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["bedrock:InvokeModel", "bedrock:Converse"],
        resources: ["arn:aws:bedrock:*::foundation-model/*", `arn:aws:bedrock:*:${this.account}:inference-profile/*`],
      }),
    );

    const apiFn = new NodejsFunction(this, "BuyerApiFn", {
      ...comum,
      entry: path.join(raiz, "apps/buyer/src/handlers/api-lambda.ts"),
      timeout: Duration.seconds(15),
      environment: {
        ...buyerEnv,
        WORKER_FUNCTION_NAME: workerFn.functionName,
        USER_POOL_CLIENT_ID: userPoolClient.userPoolClientId,
      },
    });
    table.grantReadWriteData(apiFn);
    workerFn.grantInvoke(apiFn);

    const authorizer = new HttpUserPoolAuthorizer("CognitoAuth", userPool, { userPoolClients: [userPoolClient] });
    const buyerApi = new HttpApi(this, "BuyerApi", {
      description: "API do agente (exige access token do Cognito em todas as rotas)",
      defaultAuthorizer: authorizer,
      corsPreflight: {
        allowOrigins: ["*"],
        allowMethods: [CorsHttpMethod.GET, CorsHttpMethod.POST],
        allowHeaders: ["authorization", "content-type"],
      },
    });
    const apiInt = new HttpLambdaIntegration("BuyerInt", apiFn);
    buyerApi.addRoutes({ path: "/tasks", methods: [HttpMethod.POST], integration: apiInt });
    buyerApi.addRoutes({ path: "/tasks/{id}", methods: [HttpMethod.GET], integration: apiInt });
    buyerApi.addRoutes({ path: "/config", methods: [HttpMethod.GET], integration: apiInt });

    // ---------------- Frontend (Lambda + API Gateway) ----------------
    // A conta do curso bloqueia CloudFront por SCP; servimos a página única por uma Lambda.
    const webFn = new NodejsFunction(this, "WebFn", {
      ...comum,
      memorySize: 256,
      entry: path.join(raiz, "apps/buyer/src/handlers/web-lambda.ts"),
      timeout: Duration.seconds(5),
      bundling: { ...comum.bundling, loader: { ".html": "text" } },
      environment: {
        COGNITO_REGION: this.region,
        USER_POOL_CLIENT_ID: userPoolClient.userPoolClientId,
        BUYER_API_URL: buyerApi.apiEndpoint,
        SELLER_API_URL: sellerApi.apiEndpoint,
      },
    });
    const webApi = new HttpApi(this, "WebApi", {
      description: "Frontend estático (a página é pública; as ações exigem login no Cognito)",
      defaultIntegration: new HttpLambdaIntegration("WebInt", webFn),
    });

    new CfnOutput(this, "SiteUrl", { value: webApi.apiEndpoint });
    new CfnOutput(this, "SellerApiUrl", { value: sellerApi.apiEndpoint });
    new CfnOutput(this, "BuyerApiUrl", { value: buyerApi.apiEndpoint });
    new CfnOutput(this, "UserPoolId", { value: userPool.userPoolId });
    new CfnOutput(this, "UserPoolClientId", { value: userPoolClient.userPoolClientId });
    new CfnOutput(this, "WalletKeyId", { value: walletKey.keyId });
    new CfnOutput(this, "PaymentRoleArn", { value: paymentRole.roleArn });
    new CfnOutput(this, "TasksTable", { value: table.tableName });
  }
}
