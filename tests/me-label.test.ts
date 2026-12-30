import {test} from "node:test";
import assert from "node:assert/strict";
import {labelPdf} from "../supabase/functions/melhor-envio-oficial/label.ts";
import {employeeCan} from "../supabase/functions/melhor-envio-oficial/permissions.ts";

const pdf="%PDF-1.7\nfixture\n%%EOF";
test("somente a equipe com acesso a pedidos e fretes pode imprimir, sem liberar pagamentos",()=>{
  assert.equal(employeeCan(["orders"],"orderPrint"),false);
  assert.equal(employeeCan(["me_settings"],"orderPrint"),false);
  assert.equal(employeeCan(["orders","me_orders"],"orderPrint"),true);
  assert.equal(employeeCan(["orders","me_orders"],"orderPay"),false);
});
test("consulta apenas o PDF oficial da etiqueta pelo identificador do envio",async()=>{
  const data=await labelPdf("abc","token","mail@example.org",async(url,opts)=>{
    assert.equal(String(url),"https://melhorenvio.com.br/api/v2/me/imprimir/pdf/abc");
    assert.equal(new Headers(opts?.headers).get("authorization"),"Bearer token");
    assert.equal(opts?.redirect,"manual");
    return new Response(pdf);
  });
  assert.equal(new TextDecoder().decode(data),pdf);
});
test("decodifica arquivo em base64 e valida o PDF",async()=>{
  const bytes=await labelPdf("a","token","mail",async()=>Response.json({pdf:btoa(pdf)}));
  assert.equal(new TextDecoder().decode(bytes),pdf);
});
test("não repassa credencial para o endereço do arquivo",async()=>{
  let count=0;
  const result=await labelPdf("a","token","mail",async(_,opts)=>{
    if(count++===0)return Response.redirect("https://arquivos.melhorenvio.com.br/label");
    assert.equal(new Headers(opts?.headers).has("authorization"),false);
    return new Response(pdf);
  });
  assert.equal(count,2);
  assert.equal(result.length,pdf.length);
});
test("recusa link externo, login HTML, arquivo incompleto e erros do provedor",async()=>{
  for(const res of [Response.redirect("https://melhorenvio.com.br.example.org/test"),new Response("<html>login</html>"),new Response("%PDF-1.4"),new Response(null,{status:403}),new Response(null,{status:500})]){
    let count=0;
    await assert.rejects(labelPdf("a","token","mail",async()=>{count++;return res;}));
    assert.equal(count,1);
  }
});
test("PDF de produção em resposta unitária com URL temporária do Melhor Envio no S3",async()=>{
  const address="https://me-0047-prod.s3.amazonaws.com/example.pdf?key=example";
  for(const payload of [[address],{"file.pdf":address},{data:[address]},{url:address}]){
    let requests=0;
    const bytes=await labelPdf("abc","token","mail",async(url,opts)=>{
      if(requests++===0)return Response.json(payload);
      assert.equal(String(url),address);
      assert.equal(new Headers(opts?.headers).has("authorization"),false);
      return new Response(pdf);
    });
    assert.equal(requests,2);
    assert.equal(new TextDecoder().decode(bytes),pdf);
  }
});
test("não segue outros buckets, domínios parecidos ou listas ambíguas",async()=>{
  const actual="https://me-0047-prod.s3.amazonaws.com/a.pdf";
  for(const body of [[actual,actual],["https://other.s3.amazonaws.com/a"],["https://me-0047-prod.s3.amazonaws.com.example.org/a"]]){
    let requests=0;
    await assert.rejects(()=>labelPdf("a","token","mail",async()=>{requests++;return Response.json(body);}));
    assert.equal(requests,1);
  }
});

import {needsDace} from "../supabase/functions/melhor-envio-oficial/label.ts";

test("documentos de postagem distinguem DACE e NF-e para o mesmo pedido",async()=>{
  for(const [order,expected] of [
    [{non_commercial:true,dce:{},invoice:null},true],
    [{non_commercial:false,dce:null,invoice:{key:"example"}},false],
    [{non_commercial:true,dce:null},true],
    [{data:{dce:{}}},true],
  ] as const){
    assert.equal(await needsDace("order","token","mail",async url=>{
      assert.equal(String(url),"https://melhorenvio.com.br/api/v2/me/orders/order");
      return Response.json(order);
    }),expected);
  }
});
test("falhas ou id divergente não resultam em impressão incompleta",async()=>{
  for(const response of [Response.json({}),Response.json({id:"other",non_commercial:false}),new Response(null,{status:503})])
    await assert.rejects(()=>needsDace("order","token","mail",async()=>response));
});
test("DACE usa a rota oficial e o id da mesma etiqueta",async()=>{
  const file=await labelPdf("abc","token","mail",async(url,opts)=>{
    assert.equal(String(url),"https://melhorenvio.com.br/api/v2/me/imprimir/dace/pdf/abc");
    assert.equal(new Headers(opts?.headers).get("authorization"),"Bearer token");
    return new Response(pdf);
  },"dace");
  assert.equal(new TextDecoder().decode(file),pdf);
});
