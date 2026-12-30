// Forum application parser: input stays on the director's device until saved.
export const fields = [
 ['firstName','Имя',/^1\s*\.\s*1\s*\.\s*имя\s*:/iu],['lastName','Фамилия',/^1\s*\.\s*2\s*\.\s*фамилия\s*:/iu],
 ['birthplace','Место рождения',/^1\s*\.\s*3\s*\.\s*место\s+рождения\s*:/iu],['birthdate','Дата рождения',/^1\s*\.\s*4\s*\.\s*дата\s+рождения\s*:/iu],
 ['age','Возраст персонажа',/^1\s*\.\s*5\s*\.\s*возраст[^:]*:/iu],['nationality','Национальность',/^1\s*\.\s*6\s*\.\s*национальность\s*:/iu],
 ['marital','Семейное положение',/^1\s*\.\s*7\s*\.\s*семейное\s+положение\s*:/iu],['address','Адрес',/^2\s*\.\s*1\s*\.[^:]*:/iu],
 ['phone','Телефон',/^2\s*\.\s*2\s*\.[^:]*:/iu],['career','Прошлая служба',/^3\s*\.\s*1\s*\.?[^:]*:/iu],
 ['passport','Паспорт',/^4\s*\.\s*1\s*\.[^:]*:/iu],['biography','Автобиография',/^4\s*\.\s*2\s*\.[^:]*:/iu],
 ['medical','Медицинская карта',/^4\s*\.\s*3\s*\.[^:]*:/iu],['licenses','Лицензии',/^4\s*\.\s*4\s*\.[^:]*:/iu],
 ['range','Тир',/^4\s*\.\s*5\s*\.[^:]*:/iu],['military','Военный билет',/^4\s*\.\s*6\s*\.[^:]*:/iu],
 ['history','История наказаний и ников',/^4\s*\.\s*7\s*\.[^:]*:/iu],['referral','Источник информации',/^откуда\s+узнали[^:]*:/iu],
 ['discord','Discord',/^дискорд\s*:/iu],['vk','ВКонтакте',/^вконтакте\s*:/iu],['realAge','Реальный возраст',/^ваш\s+реальный\s+возраст\s*:/iu],['about','О себе',/^информация\s+о\s+себе\s*:/iu]
];
export function parseApplication(raw){
 const result=Object.fromEntries(fields.map(([k])=>[k,'']));let active=null;const unrecognized=[];
 for(const original of String(raw).replace(/\r\n?/g,'\n').split('\n')){
  const line=original.trim();if(!line)continue;
  const found=fields.find(([, , re])=>re.test(line));
  if(found){active=found[0];const tail=line.replace(found[2],'').trim();if(tail)result[active]+=(result[active]?'\n':'')+tail;continue;}
  if(/^\d+\s*\.\s*(личная информация|контакты|карьера|документация|\(\()/iu.test(line)){active=null;continue;}
  if(/^\d+\s*\.\s*\d+\s*\.?\s*[^:]+:/u.test(line)){active=null;unrecognized.push(line);continue;}
  if(active)result[active]+=(result[active]?'\n':'')+line;else unrecognized.push(line);
 }
 return {values:result,missing:fields.filter(([k])=>!result[k]).map(([k])=>k),unrecognized};
}
