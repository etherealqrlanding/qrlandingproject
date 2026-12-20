-- ─────────────────────────────────────────────────────────
-- Nosotros, Preguntas frecuentes y Términos en portugués, y el inglés de Nosotros al día.
--
-- Qué pasaba: el contenido editable (settings: about_page, faq_page, terms_page) solo tenía español e inglés; el panel
-- editaba solo el español y decía que "el sitio traduce solo", pero nada traducía. Resultado: el inglés quedó con la frase
-- vieja del traslado ("round-trip transfer included in most packages") y el portugués se veía en español.
--
-- Qué hace: (1) completa el inglés de Nosotros con la frase nueva, solo si todavía tiene la vieja; (2) carga el portugués
-- de Nosotros y de las 14 preguntas frecuentes actuales, solo donde el portugués está vacío (no pisa nada que alguien haya
-- escrito). (3) carga el portugués de los Términos y Condiciones (el inglés ya estaba completo y no se toca), también solo si está vacío. Si las filas no existen (base nueva), no hace nada.
-- ─────────────────────────────────────────────────────────

UPDATE settings
   SET value = value || jsonb_build_object(
         'body_en', replace(value->>'body_en',
                            'with round-trip transfer included in most packages',
                            'with round-trip transfer from your hotel available on most experiences'),
         'title_pt', COALESCE(NULLIF(value->>'title_pt', ''), 'Sobre nós'),
         'body_pt', COALESCE(NULLIF(value->>'body_pt', ''), $p$Na Tango QR conectamos viajantes do mundo todo com as casas de tango mais emblemáticas de Buenos Aires.

Selecionamos os melhores shows e jantares, com traslado desde o seu hotel disponível na maioria das experiências, para que você viva uma noite portenha inesquecível. Você reserva em minutos e nossa equipe acompanha você em cada passo.$p$)
       ),
       updated_at = NOW()
 WHERE key = 'about_page' AND jsonb_typeof(value) = 'object' AND value ? 'body_en';

WITH t(q_es, q_pt, a_pt) AS (VALUES
  ($q$¿Qué incluye la reserva?$q$, $q$O que está incluído na reserva?$q$, $q$Depende da experiência que você escolher: cada casa de tango oferece diferentes níveis com jantar, show, bebida e traslado. Você verá o detalhe exato do que inclui cada opção antes de pagar, na página da casa.$q$),
  ($q$¿Por qué necesito un link o código para entrar a la plataforma?$q$, $q$Por que preciso de um link ou código para entrar na plataforma?$q$, $q$É uma plataforma exclusiva para clientes indicados pela nossa rede de recomendadores autorizados (hotéis, guias, motoristas, agências). O link ou QR que compartilharam com você dá acesso a preços oficiais com a garantia da Tango QR. Se você o perdeu, peça para essa pessoa reenviá-lo.$q$),
  ($q$¿Cómo reservo y cuándo se confirma mi lugar?$q$, $q$Como reservo e quando meu lugar é confirmado?$q$, $q$Você escolhe a casa, a data e o número de pessoas, e paga online. A confirmação é automática: você recebe o comprovante por e-mail assim que o pagamento é creditado, sem precisar esperar resposta de ninguém.$q$),
  ($q$¿Qué métodos de pago aceptan?$q$, $q$Quais formas de pagamento vocês aceitam?$q$, $q$Você pode pagar com cartão de crédito, débito ou saldo em conta (processado em pesos argentinos via Mercado Pago), com PIX em reais, ou em dinheiro diretamente com quem indicou a experiência.$q$),
  ($q$Los precios están en dólares (USD), ¿en qué moneda se cobra realmente?$q$, $q$Os preços estão em dólares (USD): em que moeda a cobrança é feita de fato?$q$, $q$Os preços em USD são de referência. Com cartão (Mercado Pago), a cobrança é processada em pesos argentinos (ARS) à taxa de câmbio do momento; com PIX, em reais brasileiros (BRL). Se você pagar em dinheiro, combina o valor diretamente com quem indicou a experiência.$q$),
  ($q$Soy de Brasil, ¿puedo pagar con PIX en reales?$q$, $q$Sou do Brasil, posso pagar com PIX em reais?$q$, $q$Sim. No momento do pagamento você pode escolher PIX: geramos um QR com o valor em reais (BRL) na cotação vigente, e a reserva é confirmada automaticamente assim que o pagamento é creditado.$q$),
  ($q$Si pago en efectivo con quien me recomendó la experiencia, ¿cuándo queda confirmada mi reserva?$q$, $q$Se eu pagar em dinheiro a quem me indicou a experiência, quando minha reserva fica confirmada?$q$, $q$A reserva fica registrada, mas pendente até que o pagamento em dinheiro seja combinado no momento do serviço. Se você preferir a confirmação imediata, pode pagar online com cartão ou PIX.$q$),
  ($q$¿Es seguro pagar en la plataforma?$q$, $q$É seguro pagar na plataforma?$q$, $q$Sim. Os pagamentos com cartão são processados pelo Mercado Pago e os pagamentos com PIX pelo nosso provedor de reais, ambos com criptografia de ponta a ponta. Você nunca digita os dados do seu cartão diretamente no nosso site.$q$),
  ($q$¿Cómo me pongo en contacto con ustedes?$q$, $q$Como entro em contato com vocês?$q$, $q$Depois de fazer a reserva, enviamos por e-mail todas as informações de contato. Nesse e-mail você encontrará como falar conosco para qualquer alteração, cancelamento, reembolso ou dúvida sobre o status do seu pedido. Confira esse e-mail (e a pasta de spam, por precaução): é o caminho para gerenciar tudo o que diz respeito à sua reserva.$q$),
  ($q$¿Puedo cancelar mi reserva o pedir un reembolso?$q$, $q$Posso cancelar minha reserva ou pedir reembolso?$q$, $q$Sim. Confira o e-mail de confirmação que enviamos quando você reservou: lá você encontrará como falar conosco para pedir o cancelamento ou o reembolso. Se você pagou com cartão, o reembolso é processado pelo mesmo meio.$q$),
  ($q$¿Puedo modificar la fecha o la cantidad de personas después de reservar?$q$, $q$Posso alterar a data ou o número de pessoas depois de reservar?$q$, $q$Sim, desde que haja disponibilidade. Confira o e-mail de confirmação da sua reserva: lá consta como entrar em contato conosco para gerenciar a alteração.$q$),
  ($q$¿Los menores de edad pagan lo mismo que los adultos?$q$, $q$Crianças pagam o mesmo que adultos?$q$, $q$Não, a maioria das casas tem um preço reduzido para crianças (em geral entre 3 e 10 anos). O preço exato conforme a idade é mostrado em cada experiência no momento de reservar.$q$),
  ($q$¿Necesito imprimir algo o llevar algún comprobante?$q$, $q$Preciso imprimir algo ou levar algum comprovante?$q$, $q$Não é preciso imprimir nada. Basta mostrar o e-mail de confirmação no celular na entrada da casa.$q$),
  ($q$¿Cómo sé a qué hora tengo que llegar?$q$, $q$Como sei a que horas devo chegar?$q$, $q$Cada casa tem seus próprios dias e horários de funcionamento, que você verá na seção "Dias e horários" da página dela. Se a sua experiência inclui traslado, entramos em contato com você com os detalhes antes da data.$q$)
)
UPDATE settings s
   SET value = jsonb_set(s.value, '{items}', (
         SELECT jsonb_agg(
                  CASE WHEN t.q_es IS NOT NULL AND COALESCE(it.elem->>'q_pt', '') = '' AND COALESCE(it.elem->>'a_pt', '') = ''
                       THEN it.elem || jsonb_build_object('q_pt', t.q_pt, 'a_pt', t.a_pt)
                       ELSE it.elem END
                  ORDER BY it.ord)
           FROM jsonb_array_elements(s.value->'items') WITH ORDINALITY AS it(elem, ord)
           LEFT JOIN t ON t.q_es = it.elem->>'q_es'
       )),
       updated_at = NOW()
 WHERE s.key = 'faq_page' AND jsonb_typeof(s.value->'items') = 'array' AND jsonb_array_length(s.value->'items') > 0;

UPDATE settings
   SET value = value || jsonb_build_object(
         'title_pt', COALESCE(NULLIF(value->>'title_pt', ''), 'Termos e Condições'),
         'body_pt', COALESCE(NULLIF(value->>'body_pt', ''), $t$Última atualização: 14 de agosto de 2026

1. OBJETO E ACEITAÇÃO
Estes Termos e Condições regulam o uso da plataforma Tango QR (doravante, "a Plataforma") e a contratação de experiências de jantar com show de tango em Buenos Aires por meio dela. Ao acessar a Plataforma, reservar ou comprar uma experiência, o usuário declara ter lido, entendido e aceitado estes Termos em sua totalidade. Se não concordar com alguma de suas cláusulas, pedimos que não utilize a Plataforma.

2. QUEM SOMOS
A Tango QR é uma plataforma de venda e gestão de reservas que conecta os passageiros com casas de tango e espaços parceiros em Buenos Aires. Não somos proprietários nem operadores das casas de tango: atuamos como intermediários entre o passageiro e o operador de cada experiência, que é o responsável por prestar o serviço contratado (jantar, show, bebidas e demais prestações detalhadas em cada opção).

3. ACESSO À PLATAFORMA
O acesso à Plataforma é exclusivo para passageiros indicados por um recomendador autorizado (hotel, concierge, agência ou vendedor com código próprio). Sem um código de recomendador ativo, não é possível navegar pelo catálogo nem fazer uma reserva. O código utilizado fica associado à reserva para todos os efeitos de rastreabilidade e comissões, e não afeta o preço final pago pelo passageiro.

4. RESERVAS E CONFIRMAÇÃO
A reserva é considerada confirmada assim que o pagamento é creditado (Mercado Pago ou PIX) ou, no caso de pagamento em dinheiro, assim que o recomendador confirma ter recebido a cobrança. O passageiro receberá um e-mail de confirmação com um voucher que inclui um código QR de verificação: é o comprovante que deve ser apresentado na casa de tango no dia da experiência. Cada opção de reserva indica seus próprios dias e horários de disponibilidade, vagas e condições (por exemplo, se inclui jantar, traslado ou se é apenas o show); é responsabilidade do passageiro revisar esses dados antes de confirmar.

5. PREÇOS E FORMAS DE PAGAMENTO
Os preços são publicados como referência em dólares norte-americanos (USD). Conforme a forma de pagamento escolhida, a cobrança é processada em pesos argentinos (ARS) por meio do Mercado Pago, ou em reais brasileiros (BRL) por meio do PIX, ambos convertidos à taxa de câmbio vigente no momento da compra. O pagamento em dinheiro é combinado diretamente com o recomendador, na moeda e no valor que este informar. Os preços podem variar sem aviso prévio até o momento em que a reserva é confirmada e paga; uma vez confirmada, o preço pago não sofre alterações.

6. TRASLADOS
Algumas experiências incluem traslado de ida e volta desde hotéis de determinadas zonas da Cidade de Buenos Aires (Centro, Recoleta, Puerto Madero, San Telmo, Palermo e Retiro, conforme a casa), seja incluído no preço ou como serviço opcional com custo adicional. O passageiro deve informar seu hotel e o número do quarto ao reservar para que o traslado possa ser coordenado; se sua hospedagem não estiver dentro das zonas de cobertura, deverá combinar com o operador um ponto de encontro próximo. Os horários de pickup são aproximados e podem ser ajustados por motivos operacionais (trânsito, clima, número de passageiros).

7. ALTERAÇÃO DE RESERVAS
O passageiro pode solicitar a alteração da data, do número de pessoas ou de outros dados da sua reserva dentro do prazo indicado no e-mail de confirmação, sujeito à disponibilidade da nova data ou opção escolhida. As alterações que implicarem diferença de preço são cobradas ou reembolsadas conforme o caso.

8. CANCELAMENTOS E REEMBOLSOS
O passageiro pode solicitar o cancelamento da sua reserva dentro do prazo indicado no e-mail de confirmação, por meio do link de gestão incluído nesse mesmo e-mail. Os cancelamentos feitos dentro desse prazo dão direito ao reembolso do pagamento, quando este tiver sido feito por Mercado Pago ou PIX, pelo mesmo meio utilizado para pagar. Os cancelamentos fora desse prazo, as ausências sem aviso ("no-show") e os pagamentos combinados em dinheiro com o recomendador ficam sujeitos à política específica informada em cada caso, e podem não dar direito a reembolso. A Tango QR reserva-se o direito de cancelar ou reprogramar uma reserva por causas alheias à sua vontade (por exemplo, fechamento da casa de tango, casos de força maior), hipótese em que será oferecida a reprogramação ou o reembolso total.

9. DADOS DO PASSAGEIRO
Para emitir o voucher e permitir o ingresso na experiência, são solicitados dados do passageiro titular da reserva (nome, DNI ou documento equivalente, e-mail e, opcionalmente, telefone). É responsabilidade do passageiro que esses dados estejam corretos e coincidam com o documento que apresentará no dia da experiência.

10. RECOMENDADORES
Os recomendadores (hotéis, concierges, agências ou pessoas com código próprio) atuam de forma independente e não são funcionários, representantes nem sócios da Tango QR. Sua função é divulgar as experiências por meio do seu código ou QR pessoal e, em alguns casos, gerenciar a cobrança em dinheiro em nome do operador. A Tango QR não se responsabiliza por acordos, promessas ou informações prestadas por um recomendador que não estejam refletidas nestes Termos ou no detalhe de cada experiência publicado na Plataforma.

11. PROPRIEDADE INTELECTUAL
O nome, o logotipo, o design e os conteúdos da Plataforma são propriedade da Tango QR ou de seus licenciantes, e estão protegidos pela legislação vigente em matéria de propriedade intelectual. Fica proibida sua reprodução, distribuição ou uso comercial sem autorização prévia e por escrito.

12. LIMITAÇÃO DE RESPONSABILIDADE
A Tango QR facilita a reserva e o pagamento de experiências operadas por terceiros. A prestação do serviço em si (jantar, show, bebidas, qualidade artística, condições do local) é responsabilidade da casa de tango correspondente. A Tango QR não responde por danos indiretos, perda de diversão ou outros prejuízos decorrentes da prestação do serviço por parte do operador, sem prejuízo de acompanhar o passageiro na reclamação correspondente perante o operador quando solicitado.

13. MODIFICAÇÕES DESTES TERMOS
A Tango QR pode atualizar estes Termos e Condições a qualquer momento para refletir mudanças operacionais, legais ou do serviço. A versão vigente é sempre a publicada nesta mesma página, com sua data de última atualização. O uso continuado da Plataforma após uma atualização implica a aceitação dos novos termos.

14. LEI APLICÁVEL E FORO
Estes Termos são regidos pelas leis da República Argentina. Para qualquer controvérsia decorrente de sua interpretação ou aplicação, as partes se submetem à jurisdição dos tribunais ordinários da Cidade Autônoma de Buenos Aires, sem prejuízo dos direitos que assistam ao consumidor conforme a legislação de defesa do consumidor vigente.

15. CONTATO
Em caso de qualquer dúvida sobre estes Termos e Condições ou sobre uma reserva em particular, você pode nos escrever por e-mail pela seção Contato da Plataforma.$t$)
       ),
       updated_at = NOW()
 WHERE key = 'terms_page' AND jsonb_typeof(value) = 'object' AND value ? 'body_es';
