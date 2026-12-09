/** USDC tem 6 casas decimais. Todo o controle de orçamento usa inteiros (micro-USDC). */
export const USDC_DECIMALS = 6;

const DECIMAL = /^\d+(\.\d{1,6})?$/;

/** "0.05" -> 50000. Lança erro para formatos inválidos (sem float). */
export function parseUsdc(valor: string): number {
  const v = valor.trim();
  if (!DECIMAL.test(v)) throw new Error(`Valor USDC inválido: "${valor}"`);
  const [inteiro, frac = ""] = v.split(".");
  return Number(inteiro) * 10 ** USDC_DECIMALS + Number(frac.padEnd(USDC_DECIMALS, "0"));
}

/** 50000 -> "0.05" */
export function formatUsdc(atomico: number): string {
  const inteiro = Math.floor(atomico / 10 ** USDC_DECIMALS);
  const frac = String(atomico % 10 ** USDC_DECIMALS).padStart(USDC_DECIMALS, "0").replace(/0+$/, "");
  return frac ? `${inteiro}.${frac.length < 2 ? frac.padEnd(2, "0") : frac}` : `${inteiro}.00`;
}
