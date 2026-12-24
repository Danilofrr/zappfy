import { describe, expect, test } from "bun:test";
import { buildProfitPurchasePlan, profitWindow, summarizeProfitRecords, businessDay, type ProfitPlanInput } from "../src/lib/profit-purchase-plan";
import type { Product } from "../src/lib/store";

const product: Product={id:"game",name:"Game",category:"Games",price:250,cost:120,stock:60,minStock:5};
const today="2026-12-24";
const base: ProfitPlanInput={
  products:[product], sales:[{product_id:"game",sale_day:today,quantity:360}],pending:[],
  window:profitWindow("30",today),strategy:"balanced",leadDays:7,boxSizes:{game:60},
  goal:30000,budget:null,estimatedOperating:4200,recordedGross:0,recordedOperating:0,
};
describe("metas de lucro e compra inteligente",()=>{
  test("ciclo de 15 a 15 e períodos futuros não contam o dia já registrado duas vezes",()=>{
    expect(profitWindow("cycle",today)).toEqual({start:"2026-12-15",end:"2027-01-15",today,futureStart:"2026-12-25",days:31,remainingDays:21});
    expect(profitWindow("cycle","2027-01-14").remainingDays).toBe(0);
    expect(profitWindow("90",today).remainingDays).toBe(90);
    expect(businessDay("2026-12-25T01:30:00Z")).toBe(today);
  });
  test("compra por caixas, respeita orçamento e não conta estoque excedente como lucro",()=>{
    const plan=buildProfitPurchasePlan({...base,budget:14400});
    const row=plan.rows[0];
    expect(row.buyQuantity).toBe(120);
    expect(row.projectedSales).toBeLessThanOrEqual(row.expectedDemand);
    expect(plan.investment).toBe(14400);
    expect(plan.projectedProfit).toBe(row.projectedSales*130-4200);
    expect(plan.shortfall).toBeGreaterThan(0);
  });
  test("abate estoque e compras a caminho, mas não considera chegada atrasada confirmada",()=>{
    const pending=[{product_id:"game",product_name:"Game",quantity:100,order_date:today}];
    const noPending=buildProfitPurchasePlan(base).rows[0];
    const withPending=buildProfitPurchasePlan({...base,pending}).rows[0];
    expect(withPending.incoming).toBe(100);
    expect(withPending.buyQuantity).toBeLessThan(noPending.buyQuantity);
    const late=buildProfitPurchasePlan({...base,pending:[{...pending[0],order_date:"2026-12-01"}]}).rows[0];
    expect(late.incoming).toBe(0);
    expect(late.overdue).toBe(100);
    expect(late.buyQuantity).toBe(0);
  });
  test("sem histórico, sem margem, orçamento zero e prazo longo não geram compra",()=>{
    expect(buildProfitPurchasePlan({...base,sales:[]}).unitsToBuy).toBe(0);
    expect(buildProfitPurchasePlan({...base,products:[{...product,cost:300}]}).unitsToBuy).toBe(0);
    expect(buildProfitPurchasePlan({...base,budget:0}).unitsToBuy).toBe(0);
    expect(buildProfitPurchasePlan({...base,window:profitWindow("month","2026-12-30")}).unitsToBuy).toBe(0);
  });
  test("progresso considera despesas já registradas e não duplica custo do estoque",()=>{
    const state={orders:[
      {date:"2026-12-24T12:00:00Z",status:"entregue",total:250,payment:"cartao",notes:"Taxa 4% (R$ 10,00) — absorvida",items:[{qty:1,cost:120}]},
      {date:today,status:"cancelado",total:100,payment:"pix",items:[{qty:1,cost:50}]},
    ],expenses:[
      {date:today,category:"mercadorias",amount:1000},
      {date:today,category:"aluguel",amount:30},
      {date:today,category:"ads",amount:60},
    ],ads:[{date:today,invested:40}],settings:{motoboyFee:5,adsTaxPct:10}};
    const result=summarizeProfitRecords(state,[{return_date:today,value_at_risk:20,status:"perdido"}],today,"2026-12-25");
    expect(result.gross).toBe(130);
    expect(result.operating).toBe(109);
    expect(result.profit).toBe(21);
    const plan=buildProfitPurchasePlan({...base,recordedGross:130,recordedOperating:109,estimatedOperating:50});
    expect(plan.recordedProfit).toBe(21);
    expect(plan.remainingOperating).toBe(0);
    expect(plan.projectedProfit).toBe(21+plan.futureGross);
  });
  test("comprar caixa maior que a previsão não transforma sobra em venda",()=>{
    const plan=buildProfitPurchasePlan({...base,products:[{...product,stock:0}],boxSizes:{game:300},goal:50000});
    expect(plan.rows[0].buyQuantity).toBe(300);
    expect(plan.rows[0].extraUnits).toBeGreaterThan(0);
    expect(plan.rows[0].projectedSales).toBeLessThan(300);
    expect(plan.shortfall).toBeGreaterThan(0);
    expect(buildProfitPurchasePlan({...base,products:[{...product,stock:0}],boxSizes:{game:1000},goal:50000}).unitsToBuy).toBe(0);
  });
  test("crescimento aumenta a demanda mas não inventa venda sem histórico",()=>{
    const conservative=buildProfitPurchasePlan({...base,strategy:"conservative"}).rows[0];
    const growth=buildProfitPurchasePlan({...base,strategy:"growth"}).rows[0];
    expect(growth.expectedDemand).toBeGreaterThan(conservative.expectedDemand);
    expect(buildProfitPurchasePlan({...base,strategy:"growth",sales:[]}).unitsToSell).toBe(0);
  });
});
