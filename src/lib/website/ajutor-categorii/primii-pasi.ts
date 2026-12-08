import { Rocket } from "lucide-react";
import type { CategorieAjutor } from "../ajutor-tipuri";

/**
 * Categoria „Primii pași” din centrul de ajutor.
 *
 * ⚠ TEXTELE SUNT CIORNĂ, scrise dintr-un audit al codului panoului, nu din cap.
 * Vezi `../ajutor.ts` pentru cum s-a făcut auditul și ce reguli de scriere se
 * aplică. Clientul le corectează.
 */
export const PRIMII_PASI: CategorieAjutor = {
  slug: "primii-pasi",
  titlu: "Primii pași",
  descriere: "Cont nou, panoul de administrare și publicarea magazinului.",
  icon: Rocket,
  grupuri: [
    {
      titlu: "Intrarea în cont și configurarea magazinului",
      ghiduri: [
        {
          slug: "cum-confirmi-conectarea-cu-codul-primit-pe-email",
          titlu: "Cum confirmi conectarea cu codul primit pe email",
          rezumat: "Cu verificarea în doi pași activă, după parolă introduci un cod de 6 cifre primit pe email.",
          pasi: [
            "Conectează-te cu emailul și parola. Dacă ai verificarea în doi pași activă, ajungi pe ecranul \"Verificare în doi pași\".",
            "Deschide emailul primit. Codul de 6 cifre apare chiar în subiectul mesajului.",
            {
              text: "Scrie codul în câmpul \"Cod de verificare\".",
              captura: { alt: "Ecranul de verificare în doi pași, cu câmpul pentru codul de 6 cifre.", src: "/capturi/ajutor/primii-pasi/cum-confirmi-conectarea-cu-codul-primit-pe-email.webp", raport: 16 / 10 },
            },
            "Apasă \"Verifică\".",
            "Intri în panoul de administrare, sau la pasul 1 de configurare dacă nu l-ai terminat.",
          ],
          detalii: [
            { titlu: "Cât e valabil codul", text: "Zece minute. Pe ecran scrie \"Codul este valabil 10 minute. Dacă nu ai primit emailul, verifică folderul Spam.\"." },
            { titlu: "Dacă butonul nu se apasă", text: "Butonul \"Verifică\" rămâne inactiv până introduci 6 cifre. Câmpul primește doar cifre, literele și semnele sunt ignorate automat." },
            { titlu: "Dacă a expirat sau codul e greșit", text: "Vezi \"Cod incorect sau expirat.\", \"Codul a expirat. Autentifică-te din nou.\" sau \"Sesiune expirată. Autentifică-te din nou.\". Pe acest ecran nu există buton de retrimitere. Reia conectarea de la pagina de conectare și primești un cod nou." },
            { titlu: "Cât timp nu confirmi codul", text: "Orice pagină din panou te aduce înapoi pe ecranul de verificare. Nu poți intra în panou până nu introduci codul." },
          ],
          termeni: ["2FA", "cod de 6 cifre", "verificare în doi pași", "nu primesc codul", "spam"],
        },
        {
          slug: "cum-iti-resetezi-parola-uitata",
          titlu: "Cum îți resetezi parola dacă ai uitat-o",
          rezumat: "Ceri un link pe email din pagina de conectare, apoi setezi parola nouă din acel link.",
          pasi: [
            "Pe pagina de conectare apasă \"Ai uitat parola?\", linkul din dreptul câmpului de parolă.",
            "Pe pagina \"Resetare parolă\" completează \"Adresa de email\".",
            "Apasă \"Trimite link de resetare\".",
            "Ecranul se schimbă în confirmarea \"Email trimis\".",
            "Deschide emailul primit și apasă linkul de resetare. Ajungi pe pagina \"Parolă nouă\".",
            "Completează \"Parolă nouă\" și \"Confirmă parola nouă\".",
            "Apasă \"Setează parola nouă\". Cât timp salvează, butonul scrie \"Se salvează...\".",
            "La confirmarea \"Parola a fost resetată\" apasă \"Mergi la autentificare\" și intră cu parola nouă.",
          ],
          detalii: [
            { titlu: "Ce reguli are parola nouă", text: "Minim 8 caractere, cel puțin o literă mare și cel puțin o cifră, iar cele două câmpuri trebuie să fie identice. Pagina de resetare nu afișează bifele de la înregistrare, deci verifici singur regulile înainte să salvezi. La nepotrivire apare \"Parolele nu coincid\"." },
            { titlu: "De ce mesajul de confirmare e la fel de fiecare dată", text: "Textul \"Dacă există un cont cu această adresă, vei primi un email cu instrucțiunile de resetare a parolei.\" apare indiferent dacă adresa există sau nu în platformă. Așa nu se poate afla din afară cine are cont. Dacă nu primești nimic, verifică folderul Spam și dacă ai scris adresa corect." },
            { titlu: "Dacă linkul nu mai merge", text: "Vezi \"Nu am putut reseta parola. Link-ul poate fi expirat.\". Întoarce-te la \"Ai uitat parola?\" și cere un link nou." },
            { titlu: "Dacă emailul nu pleacă", text: "Apare \"Nu am putut trimite email-ul de resetare. Încearcă din nou.\". Mai încearcă o dată butonul." },
          ],
          termeni: ["am uitat parola", "resetare", "link pe email", "parolă nouă", "recuperare cont"],
        },
        {
          slug: "cum-completezi-datele-magazinului-la-pasul-1",
          titlu: "Cum completezi datele magazinului la pasul 1 din configurare",
          rezumat: "Numele magazinului, adresa web și telefonul sunt cele trei date cu care pornește magazinul.",
          intro: "Pasul 1 apare imediat după ce îți faci contul. Ecranul se numește \"Hai să-ți creăm magazinul\", iar sus scrie \"Pasul 1 din 3\".",
          pasi: [
            "Completează \"Numele magazinului\". Este numele pe care îl văd clienții.",
            "Verifică \"Adresa web (URL) a magazinului\". Se completează singură din numele magazinului, în forma edinio.com/adresa-ta, dar o poți schimba.",
            "Așteaptă verificarea. Bifa verde din dreapta câmpului și textul \"Adresa e liberă.\" înseamnă că o poți folosi, X-ul roșu că e deja luată.",
            "Completează \"Telefonul magazinului\".",
            "Apasă \"Continuă\" și treci la alegerea aspectului.",
          ],
          detalii: [
            { titlu: "Regulile fiecărui câmp", text: "Numele magazinului are între 2 și 100 de caractere. Adresa web are între 3 și 50 de caractere și primește doar litere mici, cifre și liniuțe, iar caracterele nepermise sunt șterse pe măsură ce scrii. Telefonul poate fi scris cum ești obișnuit: 0722 123 456, +40 722 123 456 sau un fix, de exemplu 021 123 4567. Spațiile, liniuțele și prefixul +40 sunt potrivite automat." },
            { titlu: "Cum se construiește adresa web", text: "Diacriticele și spațiile din numele magazinului sunt transformate automat, ă devine a, ș devine s, ț devine t. Dacă magazinul se numește Florăria Mirei, adresa propusă este floraria-mirei, iar linkul devine edinio.com/floraria-mirei. Cât timp n-ai scris tu adresa, ea urmează numele. După ce o schimbi, rămâne cum ai scris-o." },
            { titlu: "Când butonul Continuă nu se apasă", text: "Butonul stă inactiv cât timp se verifică adresa. Dacă adresa e ocupată sau un câmp e greșit, după apăsare apare mesajul sub câmpul respectiv, de exemplu \"Adresa e deja folosită de alt magazin. Încearcă alta.\" sau \"Scrie un număr de telefon românesc, de exemplu 0722 123 456.\"." },
            { titlu: "Adresele care aparțin platformei", text: "Cuvinte ca blog, contact sau integrari sunt pagini ale platformei. Verificarea le arată ca ocupate, deci alege ceva legat de numele magazinului tău." },
            { titlu: "Domeniul propriu", text: "Adresa edinio.com/adresa-ta e cea cu care pornești. Un domeniu propriu, de exemplu magazinul-tau.ro, îl conectezi mai târziu din panou." },
          ],
          nota: "Datele se păstrează în browserul în care le-ai scris, așa că poți închide pagina și reveni. După ce magazinul e creat, adresele de configurare te duc în panoul de administrare.",
          termeni: ["onboarding", "link magazin", "slug", "număr de telefon", "adresă web", "URL magazin", "nume magazin"],
        },
        {
          slug: "cum-alegi-cum-arata-magazinul-la-pasul-2",
          titlu: "Cum alegi tema și culoarea magazinului la pasul 2",
          rezumat: "Alegi una din cele 30 de teme, culoarea principală și dacă magazinul pornește cu datele demo ale temei.",
          intro: "Ecranul se numește \"Alege cum arată\", iar sus scrie \"Pasul 2 din 3\".",
          pasi: [
            "La \"Tema magazinului\" apasă pe tema care ți se potrivește. Sub fiecare temă scrie pentru ce fel de magazin e făcută, de exemplu \"Pentru magazine de modă\". Tema aleasă primește eticheta \"Aleasă\".",
            "Ca să vezi tema întreagă, ține mouse-ul pe imaginea ei: pagina se derulează până jos. \"Vezi demo\", de sub temă, deschide magazinul ei de prezentare într-o filă nouă.",
            "La \"Culoarea principală\" e aleasă culoarea temei, primul cerc din rând. Poți alege alta: ultimul cerc, cel colorat în curcubeu, deschide selectorul pentru orice culoare.",
            "Lasă pornit \"Importă și datele demo\" dacă vrei ca magazinul să pornească arătând ca în demo, cu produsele, bannerele și categoriile de exemplu ale temei. Oprește-l ca să pornești cu catalogul gol.",
            "Apasă \"Continuă\" și treci la alegerea planului. Butonul se aprinde după ce alegi o temă; până atunci scrie \"Alege o temă ca să continui.\".",
          ],
          detalii: [
            { titlu: "Ce primește magazinul de la temă", text: "Antetul, subsolul, prima pagină, paginile de categorie și de produs, cardul de produs, fonturile și culorile temei. Numele, adresa web și telefonul rămân cele de la pasul 1." },
            { titlu: "Culoarea, după temă", text: "Când alegi o temă, culoarea principală trece pe culoarea ei. Dacă alegi apoi altă culoare, sub cercuri apare \"Magazinul primește culoarea ta în locul celei a temei.\". Dacă schimbi tema, culoarea trece pe a noii teme." },
            { titlu: "Datele demo", text: "Produsele demo sunt marcate și nu pleacă în Google, Meta, marketplace-uri sau newsletter. Intră în limita de produse a planului ales la pasul 3; dacă nu încap, tema se aplică fără ele. Le ștergi oricând din pagina \"Teme\", cu \"Șterge datele demo\"." },
            { titlu: "Le poți schimba mai târziu", text: "Tema o schimbi din pagina \"Teme\", unde găsești și \"Pune la loc designul de dinainte\". Culoarea o schimbi din editorul magazinului, fila \"Stil\"." },
            { titlu: "Pe telefon", text: "Butonul \"Continuă\" stă în bara de jos a ecranului, lângă numele temei alese, ca să nu derulezi peste toate temele. Culoarea și datele demo sunt sub listă." },
            { titlu: "Cum te întorci la pasul 1", text: "Apasă \"Înapoi\", sub culoare și datele demo. Ce ai completat la pasul 1 rămâne." },
          ],
          termeni: ["onboarding", "temă", "teme", "culoare magazin", "date demo", "aspect", "design"],
        },
        {
          slug: "cum-alegi-planul-si-creezi-magazinul",
          titlu: "Cum alegi planul și creezi magazinul la pasul 3",
          rezumat: "Alegi intervalul de facturare și planul, plătești cu cardul sau pornești testarea gratuită de 15 zile, apoi magazinul se creează.",
          pasi: [
            "După \"Continuă\" ajungi pe ecranul \"Alege planul magazinului\", cu \"Pasul 3 din 3\" sus.",
            "Alege intervalul din comutatorul de sus: \"Lunar\" sau \"Anual\". Lângă \"Anual\" scrie \"3 luni gratis\".",
            "Verifică sub preț cum se facturează, \"Facturat lunar\" sau totalul pe an, de exemplu \"2241 lei, facturat anual\".",
            "Apasă butonul planului dorit: \"Alege Basic\", \"Alege Premium\" sau \"Alege Ultra\". Ești trimis la pagina de plată cu cardul, iar butonul scrie între timp \"Te ducem la plată…\".",
            "După plată te întorci și pe ecran apare \"Îți creăm magazinul…\". Când e gata, intri în panoul de administrare.",
            "Dacă Stripe nu confirmă plata imediat, vezi ecranul \"Confirmăm plata\". Nu plăti din nou: apasă \"Reîncearcă\" peste câteva secunde, datele magazinului sunt păstrate.",
            "Dacă vrei să încerci mai întâi, apasă \"Începe gratuit\" în chenarul de sub planuri, \"Nu vrei să alegi un plan acum?\". Magazinul se creează pe loc, fără plată și fără card.",
          ],
          detalii: [
            { titlu: "Ce conține fiecare plan", text: "\"Basic\" costă 99 lei pe lună și merge până la 500 de produse. \"Premium\" costă 249 lei pe lună, merge până la 2.500 de produse și adaugă manager dedicat. \"Ultra\" costă 499 lei pe lună și are produse nelimitate și manager dedicat. Toate au comenzi nelimitate, suport 7 zile din 7 și mentenanță gratuită pe viață. Testarea gratuită ține 15 zile și merge până la 500 de produse." },
            { titlu: "Cum se calculează planul anual", text: "La facturare anuală plătești 9 luni pentru 12, adică 891 lei la Basic, 2241 lei la Premium și 4491 lei la Ultra, o dată pe an. Economia este echivalentul a 3 luni." },
            { titlu: "Ce se întâmplă cu testarea gratuită", text: "Ține 15 zile de la crearea magazinului și acceptă până la 500 de produse, cât planul Basic. În subsolul magazinului rămâne \"Creat cu Edinio\", iar echipa se poate invita doar pe un plan plătit. După ce testarea expiră, panoul se blochează pe ecranul de reactivare, de unde alegi un plan plătit. Datele rămân la locul lor." },
            { titlu: "Dacă ai deja un plan", text: "Dacă echipa Edinio ți-a activat un plan sau ai plătit și ai închis pagina înainte de întoarcere, pe pasul 3 nu mai vezi planurile, ci ecranul \"Planul tău te așteaptă\", cu planul și data până la care e activ. Apasă \"Creează magazinul\": magazinul se creează pe planul acela, fără o nouă plată." },
            { titlu: "Testarea gratuită se folosește o singură dată", text: "Chenarul de testare apare doar pe un cont care n-a avut încă un magazin și nici o testare. Al doilea magazin, din \"Adaugă un magazin\", se deschide numai cu un plan plătit. Dacă testarea a fost deja folosită, apare mesajul \"Perioada de testare gratuită a fost folosită deja pe acest cont. Alege un plan ca să creezi magazinul.\"." },
            { titlu: "Limita de produse se aplică efectiv", text: "Când o depășești, apare mesajul \"Ai atins limita de ... produse pentru planul tău. Upgradează planul pentru mai multe produse.\". Limitele sunt 500 în testarea gratuită și pe Basic, 2500 pe Premium și fără limită pe Ultra." },
            { titlu: "Dacă renunți la pagina de plată", text: "Revii pe pagina de planuri cu mesajul \"Plata a fost anulată. Alege un plan ca să continui.\". De acolo poți alege același plan sau altul, ori testarea gratuită, dacă chenarul ei e pe pagină." },
            { titlu: "Mesaje care pot opri crearea", text: "\"Planul anual nu este disponibil momentan.\" înseamnă că trebuie să treci pe \"Lunar\". \"Această adresă de magazin este deja folosită. Alege alta.\" înseamnă că cineva a luat adresa între timp: întoarce-te cu \"Înapoi\" până la pasul 1 și schimb-o. Mai pot apărea \"Nu am putut crea magazinul. Încearcă din nou.\", \"Nu am putut porni plata. Încearcă din nou.\" sau \"A apărut o eroare. Încearcă din nou.\"." },
            { titlu: "Cum arată magazinul imediat după creare", text: "Magazinul pornește cu tema și culoarea alese la pasul 2 și, dacă ai lăsat pornit \"Importă și datele demo\", cu produsele, bannerele și categoriile de exemplu ale temei. Nu e încă public: îl publici din panou, după ce adaugi produsele. Primești și emailul care anunță că magazinul tău e creat." },
          ],
          nota: "Pagina de plan se deschide doar dacă ai completat pasul 1 în același browser. Dacă o deschizi de pe alt dispozitiv, ești trimis înapoi la datele magazinului.",
          termeni: ["abonament", "prețuri", "plată card", "testare gratuită", "facturare anuală", "limita de produse", "planul tău te așteaptă", "plan activat"],
        },
        {
          slug: "cum-reactivezi-contul-dupa-expirare",
          titlu: "Cum reactivezi contul după expirarea testării sau a abonamentului",
          rezumat: "Alegi un plan plătit din ecranul de reactivare și accesul la panou revine după plată.",
          pasi: [
            "Când contul nu mai are un abonament activ, în locul panoului vezi ecranul cu titlul \"Perioada de testare gratuită a expirat\", \"Abonamentul tău a expirat\" sau \"Magazinul tău nu are un abonament activ\".",
            "Alege intervalul de facturare: \"Lunar\" sau \"Anual\".",
            "Alege unul dintre planurile plătite: \"Basic\", \"Premium\" sau \"Ultra\".",
            "Apasă \"Reactivează și plătește\".",
            "Plătește cu cardul pe pagina de plată.",
            "Te întorci pe ecranul \"Se activează abonamentul...\", care se reîmprospătează singur până se deschide accesul.",
            "Când accesul e gata intri în panoul de administrare. Dacă durează, apare și linkul \"Mergi la dashboard\".",
          ],
          detalii: [
            { titlu: "Ce se întâmplă cu datele tale", text: "Pe ecran scrie \"Datele tale (produse, comenzi, setări) sunt păstrate integral.\". Produsele, comenzile și setările rămân acolo unde le-ai lăsat." },
            { titlu: "Aici nu poți alege testarea gratuită", text: "Ecranul afișează doar planuri plătite: testarea gratuită se folosește o singură dată, la crearea primului magazin. Planul propus este cel pe care îl aveai, iar dacă nu era unul plătit, apare preselectat \"Premium\"." },
            { titlu: "Cât se reîmprospătează pagina după plată", text: "Se reîncarcă la fiecare 3 secunde, de cel mult 20 de ori, adică în jur de un minut. Dacă tot nu intri, reîncarcă pagina din browser." },
            { titlu: "Dacă plata nu pornește", text: "Vezi \"Eroare la inițializarea plății.\" sau \"Eroare de rețea. Încearcă din nou.\". Mai apasă o dată butonul, iar dacă se repetă, scrie la contact@edinio.com." },
            { titlu: "Ce mai poți face din acest ecran", text: "Din josul paginii poți apăsa \"Deconectează-te\" sau poți cere ajutor la contact@edinio.com." },
          ],
          nota: "Ecranul apare doar cât timp contul e inactiv. Când abonamentul este activ, ești trimis direct în panoul de administrare.",
          termeni: ["trial expirat", "testare expirată", "abonament expirat", "blocat", "plată", "reactivare cont"],
        },
      ],
    },
    {
      titlu: "Panoul principal",
      ghiduri: [
        {
          slug: "cum-parcurgi-lista-configureaza-ti-magazinul",
          titlu: "Cum parcurgi lista \"Configurează-ți magazinul\"",
          rezumat: "Cei patru pași de pornire din Panoul principal, ce face fiecare buton și când se bifează fiecare pas.",
          intro: "Sub bara de status găsești cardul \"Configurează-ți magazinul\", cu un contor de forma bifate/total și o bară de progres.",
          pasi: [
            {
              text: "Intră în Panou principal și uită-te la cardul \"Configurează-ți magazinul\".",
              captura: { alt: "Cardul \"Configurează-ți magazinul\" cu bara de progres și cei patru pași, unul bifat și marcat \"Gata\".", src: "/capturi/ajutor/primii-pasi/cum-parcurgi-lista-configureaza-ti-magazinul.webp", raport: 16 / 10 },
            },
            "Pasul \"Adaugă primul produs\": apasă \"Adaugă\" și ajungi în formularul de produs nou, la /dashboard/products/new.",
            "Pasul \"Personalizează magazinul\": apasă \"Personalizează\" și ajungi în /dashboard/editor.",
            "Pasul \"Publică magazinul\": apasă \"Publică\" și ajungi tot în /dashboard/editor.",
            "Pasul \"Primește prima comandă\": apasă \"Distribuie\" și linkul magazinului se copiază.",
          ],
          detalii: [
            { titlu: "Ce scrie la fiecare pas", text: "\"Adaugă primul produs\" are descrierea \"Fără produse, clienții nu au ce cumpăra.\". \"Personalizează magazinul\" are \"Adaugă logo-ul și culorile magazinului tău.\". \"Publică magazinul\" are \"Fă magazinul vizibil pentru clienții tăi.\". \"Primește prima comandă\" are \"Distribuie link-ul pe WhatsApp și rețele sociale.\"." },
            { titlu: "Când se bifează fiecare pas", text: "Primul pas se bifează când există cel puțin un produs pe magazin, activ sau nu. Al doilea se bifează fie când magazinul are logo încărcat, fie când ai intrat o dată în pagina Editează magazinul. Al treilea se bifează când magazinul este publicat. Al patrulea se bifează când există cel puțin o comandă pe magazin, în orice stare." },
            { titlu: "Butonul \"Publică\" nu publică din listă", text: "La pasul \"Publică magazinul\", butonul te duce în editor. Dacă vrei să publici dintr-un singur clic, folosește \"Publică acum\" din bara de status a Panoului principal." },
            { titlu: "Pasul 2 se ține minte în browserul curent", text: "Bifarea prin vizitarea editorului este salvată local, în browserul de pe care ai intrat. Pe alt calculator sau în alt browser pasul poate apărea din nou nebifat, dacă magazinul nu are logo încărcat." },
            { titlu: "Cum arată un pas terminat", text: "Un pas bifat apare tăiat și are eticheta \"Gata\". Primul pas nebifat este evidențiat și are butonul plin, ca să știi de unde continui." },
            { titlu: "Ce se întâmplă când bifezi tot", text: "Pe un plan plătit, cardul dispare complet din panou după ce toți cei patru pași sunt bifați. În testarea gratuită sau pe un cont fără abonament activ, în locul lui apare cardul cu îndemnul de a alege un plan." },
          ],
          termeni: ["checklist", "lista de activare", "primii pasi", "progres magazin", "gata", "configurare initiala"],
        },
        {
          slug: "cum-verifici-notificarile-din-clopotel",
          titlu: "Cum verifici notificările din clopoțelul barii de sus",
          rezumat: "Clopoțelul adună comenzile în așteptare și anunțurile platformei, cu filtre și marcare ca citite.",
          pasi: [
            "Apasă butonul cu clopoțel din bara de sus. Eticheta pentru cititoarele de ecran este \"Notificări\", iar pe buton apare numărul de necitite.",
            "În panoul deschis vezi titlul \"Notificări\" și, dacă ai necitite, eticheta cu numărul de notificări noi.",
            "Filtrează cu butoanele \"Toate\", \"Comenzi\" și \"Anunțuri\".",
            "Apasă pe o notificare de comandă, de forma \"Comandă nouă de la numele clientului\", ca să deschizi comanda.",
            "Apasă \"Marchează ca citite\" ca să ștergi toate punctele de necitit.",
            "Jos în panou, apasă \"Vezi toate comenzile\" ca să mergi la /dashboard/orders.",
          ],
          detalii: [
            { titlu: "Ce arată numărul de pe clopoțel", text: "Numărul total de notificări necitite. Când trece de 9, pe buton scrie 9+." },
            { titlu: "De unde vin notificările de comandă", text: "Doar din comenzile aflate în starea în așteptare. O comandă confirmată sau livrată nu mai generează o notificare aici. Fiecare rând arată clientul, suma și cât timp a trecut." },
            { titlu: "Cât se încarcă", text: "Se aduc cel mult 20 de comenzi în așteptare și cel mult 20 de notificări de platformă." },
            { titlu: "Cum se citește vechimea", text: "Scurt: acum, apoi în minute cu m, în ore cu h și în zile cu z." },
            { titlu: "Anunțurile nu se deschid", text: "Un anunț din listă se marchează citit când apeși pe el, dar nu duce nicăieri. Conținutul lui îl citești în secțiunea \"Noutăți\" din josul Panoului principal." },
            { titlu: "Butoane care apar doar în anumite cazuri", text: "\"Marchează ca citite\" apare doar când ai cel puțin o notificare necitită. Butoanele de filtrare apar doar când ai cel puțin o notificare. \"Vezi toate comenzile\" apare doar când există comenzi în listă." },
            { titlu: "Când nu ai nimic", text: "În panou scrie \"Nicio notificare\" și, sub, \"Comenzile și anunțurile vor apărea aici\"." },
          ],
          termeni: ["notificari", "clopotel", "comanda noua", "necitite", "marcheaza ca citite", "9+"],
        },
        {
          slug: "cum-reactionezi-la-bannerele-de-abonament",
          titlu: "Cum reacționezi la bannerele de abonament din capul panoului",
          rezumat: "Benzile colorate care pot apărea deasupra panoului și ce buton apeși la fiecare.",
          pasi: [
            "Uită-te la banda colorată din capul paginii, deasupra conținutului panoului.",
            "Dacă ești în testarea gratuită, banda îți spune câte zile mai ai, de exemplu \"7 zile rămase din testarea gratuită\". Apasă \"Alege un plan\" ca să mergi la /dashboard/settings#abonament.",
            "Dacă ai abonament plătit și plata a eșuat, scrie \"Plata abonamentului a eșuat și abonamentul a expirat. Reia plata ca să îți păstrezi magazinul activ.\". Apasă \"Reia plata\", care te duce la factura restantă.",
            "Dacă ești în perioada de grație, bannerul îți spune în câte zile va fi suspendat magazinul. Apasă \"Actualizează plata\". Dacă magazinul este deja suspendat, butonul se numește \"Reactivează acum\". Ambele duc la /dashboard/settings.",
          ],
          detalii: [
            { titlu: "Banda testării gratuite", text: "Sub numărul de zile scrie \"Alege un plan până pe ... ca să rămâi online. Anulezi oricând.\", cu data la care se încheie testarea. Cu mai mult de 3 zile rămase banda e o informare; cu 3 zile sau mai puțin își schimbă culoarea, ca atenționare. Când testarea se încheie, panoul te duce pe ecranul de reactivare." },
            { titlu: "Textul bannerului de grație", text: "\"Plata abonamentului a eșuat. Magazinul tău va fi suspendat în câteva zile dacă nu actualizezi metoda de plată.\", cu numărul de zile în text. Când mai este o singură zi, scrie că magazinul va fi suspendat mâine. Dacă magazinul este deja suspendat, mesajul devine \"Magazinul tău este suspendat și nu mai este vizibil clienților. Actualizează metoda de plată pentru a-l reactiva.\"." },
            { titlu: "Când apare fiecare banner", text: "Bannerul de plată eșuată apare doar pe un plan plătit, fără magazin suspendat, și doar când pe cont există o marcă de plată eșuată. Bannerul de grație apare doar când magazinul are o dată de suspendare setată." },
            { titlu: "Dacă \"Reia plata\" nu deschide nimic", text: "Cât timp se încarcă, pe buton scrie \"Se deschide...\". Dacă nu reușește, apare \"Eroare la deschiderea portalului de plată.\" sau, la probleme de rețea, \"Eroare de rețea. Încearcă din nou.\" Încearcă din nou după câteva momente sau intră în Setări, la secțiunea de abonament." },
            { titlu: "Bannerele nu se pot închide", text: "Nu există buton de închidere. Banda dispare când situația care a generat-o este rezolvată." },
          ],
          termeni: ["banner", "testare gratuita", "zile ramase", "plata esuata", "perioada de gratie", "suspendat", "reia plata", "reactiveaza"],
        },
      ],
    },
  ],
};
