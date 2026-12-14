import prisma from '../prisma/client';
import { Prisma } from '@prisma/client';

export interface ExchangeRateInfo {
  rate: number;
  /** Kis din ka rate use hua (nearest prior ho sakta hai). */
  rateDate?: Date;
  /** 'api' | 'manual' | ... */
  source?: string;
}

export class CurrencyService {
  /**
   * Get the exchange rate for a given currency pair on a specific date.
   * Exact date na mile to nearest PRIOR rate (date <= requested) use hota hai.
   * Koi rate na mile to loud error — silent 1.0 kabhi nahi (sirf same-currency 1).
   */
  static async getRate(
    baseCurrency: string,
    targetCurrency: string,
    dateInput: Date = new Date()
  ): Promise<number> {
    const info = await this.getRateWithMeta(baseCurrency, targetCurrency, dateInput);
    return info.rate;
  }

  /**
   * getRate ka provenance-samet version: rate + rateDate + source.
   */
  static async getRateWithMeta(
    baseCurrency: string,
    targetCurrency: string,
    dateInput: Date = new Date()
  ): Promise<ExchangeRateInfo> {
    const base = baseCurrency.toUpperCase().trim();
    const target = targetCurrency.toUpperCase().trim();

    if (base === target) {
      return { rate: 1.0 };
    }

    // Standardize to YYYY-MM-DD date at midnight
    const date = new Date(dateInput);
    date.setUTCHours(0, 0, 0, 0);

    const findNearestPrior = () =>
      prisma.exchangeRate.findFirst({
        where: {
          baseCurrency: base,
          targetCurrency: target,
          date: { lte: date },
        },
        orderBy: { date: 'desc' },
      });

    // 1. Exact date ya nearest prior rate DB se.
    let dbRate = await findNearestPrior();

    // 2. Kuch bhi nahi mila to external API sync try karo, phir dobara.
    if (!dbRate) {
      await this.syncRatesFromApi(base);
      dbRate = await findNearestPrior();
    }

    // 3. Ab bhi nahi mila (API fail ya pair missing) -> loud failure.
    if (!dbRate) {
      const day = date.toISOString().split('T')[0];
      throw new Error(`Exchange rate unavailable for ${base}→${target} on ${day}`);
    }

    return {
      rate: Number(dbRate.rate),
      rateDate: dbRate.date,
      source: dbRate.source,
    };
  }

  /**
   * Convert an amount between two currencies.
   */
  static async convert(
    amount: number,
    fromCurrency: string,
    toCurrency: string,
    date: Date = new Date()
  ): Promise<{ convertedAmount: number; rate: number }> {
    const from = fromCurrency.toUpperCase().trim();
    const to = toCurrency.toUpperCase().trim();

    if (from === to) {
      return { convertedAmount: amount, rate: 1.0 };
    }

    const rate = await this.getRate(from, to, date);
    const convertedAmount = Math.round(amount * rate * 100) / 100;

    return { convertedAmount, rate };
  }

  /**
   * Sync rates from public API for a given base currency.
   * Caches rates in the database.
   */
  static async syncRatesFromApi(baseCurrency: string): Promise<void> {
    const base = baseCurrency.toUpperCase().trim();
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);

    try {
      // open.er-api.com is free, requires no API key, and is highly available.
      const url = `https://open.er-api.com/v6/latest/${base}`;
      // 5s timeout: hung external API poore request ko block na kare.
      const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
      
      if (!response.ok) {
        throw new Error(`Failed to fetch exchange rates: HTTP ${response.status}`);
      }

      const data = (await response.json()) as {
        result: string;
        rates: Record<string, number>;
        time_last_update_utc?: string;
      };

      if (data.result !== 'success' || !data.rates) {
        throw new Error('Invalid response structure from exchange rate API');
      }

      const rates = data.rates;
      const rateDate = data.time_last_update_utc ? new Date(data.time_last_update_utc) : today;
      rateDate.setUTCHours(0, 0, 0, 0);

      // Perform batch upsert
      const upsertPromises = Object.entries(rates).map(([target, rate]) => {
        const targetUpper = target.toUpperCase().trim();
        return prisma.exchangeRate.upsert({
          where: {
            baseCurrency_targetCurrency_date: {
              baseCurrency: base,
              targetCurrency: targetUpper,
              date: rateDate,
            },
          },
          update: {
            rate: new Prisma.Decimal(rate),
          },
          create: {
            baseCurrency: base,
            targetCurrency: targetUpper,
            rate: new Prisma.Decimal(rate),
            date: rateDate,
            source: 'api',
          },
        });
      });

      // Execute in batch/chunks to avoid Postgres connection overload
      await Promise.all(upsertPromises);
      console.log(`[CurrencyService] Successfully synced exchange rates for base: ${base}`);
    } catch (error) {
      console.error(`[CurrencyService] Failed to sync rates for base: ${base}`, error);
    }
  }
}
