import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

export async function verifyReportExports(admin, entry, browser, fixtures) {
  await test.step('standalone HTML and actual Excel download use the persisted fixture scope', async () => {
    expect(process.env.GITHUB_ACTIONS).toBe('true');
    const { company, own, other } = fixtures;
    const filter={companyId:company.id,from:'2026-11-24',to:'2026-11-24',dateBasis:'ArrivalDate'};
    const query=new URLSearchParams(filter).toString();
    const memoHtml='/api/reports/MemoLogExport/export/html?'+query;
    const companyHtml='/api/dashboard/company-report.html?'+query;
    const guest=await browser.newContext({baseURL:'http://127.0.0.1:8081'});
    const page=await admin.context().newPage();
    let popup;
    try {
      expect((await guest.request.get(memoHtml)).status()).toBe(401);
      expect((await entry.request.get(companyHtml)).status()).toBe(403);
      const ownerHtml=await entry.request.get(memoHtml+'&createdBy='+other.owner);
      expect(ownerHtml.status()).toBe(200);
      const ownerText=await ownerHtml.text();
      expect(ownerText).toContain(own.number);
      expect(ownerText).not.toContain(other.number);
      const companyResponse=await page.request.get(companyHtml+'&formEfficiency=0');
      expect(companyResponse.status()).toBe(200);
      expect(companyResponse.headers()['content-security-policy']).toContain("default-src 'none'");
      expect(await companyResponse.text()).toContain('كفاءة النموذج (يدوي)</th><td>0</td>');
      const pdfPath='/api/dashboard/company-report.pdf?'+query+'&formEfficiency=0';
      expect((await entry.request.get(pdfPath)).status()).toBe(403);
      const officialPdf=await page.request.get(pdfPath);
      expect(officialPdf.status()).toBe(200);
      expect(officialPdf.headers()['content-type']).toContain('application/pdf');
      expect((await officialPdf.body()).subarray(0,5).toString()).toBe('%PDF-');
      const catalogResponse=await page.request.get('/api/reports');
      const catalog=await catalogResponse.json();
      await page.goto('/?view=reports');
      const report=catalog.find(r=>r.key==='MemoLogExport');
      await page.getByRole('button').filter({has:page.getByRole('heading',{name:report.title,exact:true})}).click();
      await page.getByLabel('الشركة',{exact:true}).selectOption(company.id);
      await page.getByLabel('أساس التاريخ',{exact:true}).selectOption('ArrivalDate');
      await page.getByLabel('من تاريخ',{exact:true}).fill(filter.from);
      await page.getByLabel('إلى تاريخ',{exact:true}).fill(filter.to);
      await expect(page.getByRole('cell',{name:own.number,exact:true})).toBeVisible();
      await expect(page.getByRole('cell',{name:other.number,exact:true})).toBeVisible();
      const opening=page.context().waitForEvent('page');
      await page.getByRole('button',{name:/معاينة مستقلة/}).click();
      popup=await opening;
      await expect(popup).toHaveURL(/\/api\/reports\/MemoLogExport\/export\/html\?/);
      await expect(popup.locator('html')).toHaveAttribute('dir','rtl');
      await expect(popup.getByRole('cell',{name:own.number,exact:true})).toBeVisible();
      await expect(popup.getByRole('cell',{name:other.number,exact:true})).toBeVisible();
      await popup.close();popup=null;
      const downloading=page.waitForEvent('download');
      await page.getByRole('button',{name:/تصدير Excel/}).click();
      const download=await downloading;
      expect(download.suggestedFilename()).toMatch(/MemoLogExport.*\.xlsx$/);
      const bytes=await readFile(await download.path());
      expect(bytes.subarray(0,2).toString()).toBe('PK');
      for(let i=1;i<=10;i++)expect(bytes.includes(Buffer.from('xl/worksheets/sheet'+i+'.xml'))).toBe(true);
      const pdfDownload=page.waitForEvent('download');
      await page.getByRole('button',{name:/تصدير PDF/}).click();
      const downloadedPdf=await pdfDownload;
      expect(downloadedPdf.suggestedFilename()).toMatch(/MemoLogExport.*\.pdf$/);
      const pdfBytes=await readFile(await downloadedPdf.path());
      expect(pdfBytes.subarray(0,5).toString()).toBe('%PDF-');
      expect(pdfBytes.length).toBeGreaterThan(1000);
    } finally {
      if(popup)await popup.close();
      await page.close();
      await guest.close();
    }
  });
}
