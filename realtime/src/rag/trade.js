// The user and the desired listing usually represent opposite sides of a deal.
const demand = /(?<!\p{L})(?:куплю|купим|покупаю|скупаю|ищу|ищем|нужен|нужна|нужно|нужны|возьму|хочу купить|хотим купить|готова? купить|приобрету|где купить|у кого(?:-нибудь)? есть|есть у кого|кто(?:-нибудь)? (?:прода[её]т|продаст|отдаст|хочет продать|готов продать))(?!\p{L})/iu;
const lookingForBuyers = /(?:кто(?:-нибудь)? (?:хочет купить|купит|покупает|ищет|готов купить|возьм[её]т)|нуж\p{L}* кому|кому (?:нуж|продать)|ищу покупател|покажи покупател|хочу продать|где продать)/iu;
const supply = /(?<!\p{L})(?:продам|продаю|прода[её]м|прода[её]тся|продаются|отдам|продажа|на продажу)(?!\p{L})/iu;
const closed = /(?<!\p{L})(?:продан[аоы]?|отдан[аоы]?|уже купил[аи]?|неактуально|не актуально|снято с продажи|не прода[её]тся|не продам|не продаю)(?!\p{L})/iu;
const priced = /(?:цена|стоимость|за)\s*[:—-]?\s*\d|\d\s*(?:₽|руб|тыс|т\.?\s*р|[рк](?!\p{L}))|(?:^|\s)\d{3,6}(?:\s|$)/iu;

export function tradeIntent(question) {
  if (lookingForBuyers.test(question)) return "buyers";
  if (demand.test(question) || /(?<!\p{L})(?:купить|продают|прода[её]т|прода[её]те|продаст)(?!\p{L})/iu.test(question))
    return "sellers";
  return null;
}

export function tradeScore(intent, quote) {
  if (!intent) return 0;
  if (closed.test(quote)) return null;
  const buyer = demand.test(quote) && !lookingForBuyers.test(quote);
  if (intent === "buyers") {
    if (!buyer || supply.test(quote)) return null;
    return /куплю|купим|хочу купить|ищу/iu.test(quote) ? 0.10 : 0;
  }
  if (buyer || /кто.{0,20}прода[её]т|есть желающие продать|можно купить|за сколько (?:продадите|отдадите)/iu.test(quote))
    return null;
  const seller = supply.test(quote);
  const price = priced.test(quote);
  if (!seller && (!price || quote.includes("?"))) return null;
  return (seller ? 0.08 : 0) + (price ? 0.11 : 0);
}
