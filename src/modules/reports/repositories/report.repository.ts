import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../../generated/prisma/client';
import { DashboardService } from 'src/modules/dashboard/dashboard.service';

import type {
  DashboardAggregation,
  DashboardQueryOptions,
} from 'src/modules/dashboard/types/dashboard.types';
import {
  PaginatedReportTransactions,
  ReportCategoryAccountFlow,
  ReportDailyFinancialTrendItem,
  ReportQueryOptions,
  ReportTransactionItem,
} from '../types/report.types';
import { REPORT_DEFAULT_LIMIT, REPORT_DEFAULT_PAGE } from '../report.constants';
import { PrismaService } from 'src/database/prisma/prisma.service';

@Injectable()
export class ReportRepository {
  constructor(
    private readonly dashboardService: DashboardService,
    private readonly prisma: PrismaService,
  ) {}

  async getFinancialReportData(
    userId: string,
    options: DashboardQueryOptions,
  ): Promise<DashboardAggregation> {
    return this.dashboardService.getDashboardAggregation(userId, options);
  }

  async getCategoryAccountFlows(
    userId: string,
    options: ReportQueryOptions = {},
  ): Promise<ReportCategoryAccountFlow[]> {
    const groups = await this.prisma.transaction.groupBy({
      by: ['categoryId', 'accountId', 'type'],
      where: this.buildTransactionWhere(userId, options),
      _sum: {
        amount: true,
      },
      _count: {
        _all: true,
      },
      orderBy: {
        _sum: {
          amount: 'desc',
        },
      },
    });

    const categoryIds = [
      ...new Set(
        groups
          .map((group) => group.categoryId)
          .filter((id): id is string => id !== null),
      ),
    ];
    const accountIds = [...new Set(groups.map((group) => group.accountId))];

    const [categories, accounts] = await Promise.all([
      categoryIds.length
        ? this.prisma.category.findMany({
            where: {
              userId,
              id: {
                in: categoryIds,
              },
            },
            select: {
              id: true,
              name: true,
            },
          })
        : Promise.resolve([]),
      accountIds.length
        ? this.prisma.account.findMany({
            where: {
              userId,
              id: {
                in: accountIds,
              },
            },
            select: {
              id: true,
              name: true,
            },
          })
        : Promise.resolve([]),
    ]);

    const categoryNames = new Map<string, string>(
      categories.map((category) => [category.id, category.name] as const),
    );
    const accountNames = new Map<string, string>(
      accounts.map((account) => [account.id, account.name] as const),
    );

    return groups.map((group) => ({
      categoryId: group.categoryId,
      categoryName: group.categoryId
        ? (categoryNames.get(group.categoryId) ?? 'Kategori tidak tersedia')
        : 'Tanpa kategori',
      accountId: group.accountId,
      accountName: accountNames.get(group.accountId) ?? 'Akun tidak tersedia',
      type: group.type as 'INCOME' | 'EXPENSE',
      totalAmount: group._sum.amount?.toString() ?? '0',
      transactionCount: group._count._all,
    }));
  }

  async getDailyFinancialTrend(
    userId: string,
    options: ReportQueryOptions,
  ): Promise<ReportDailyFinancialTrendItem[]> {
    if (!options.startDate || !options.endDate) {
      return [];
    }

    const startDate = getJakartaDateKey(options.startDate);
    const endDate = getJakartaDateKey(options.endDate);
    if (startDate > endDate) {
      return [];
    }

    const days = new Map<
      string,
      {
        income: Prisma.Decimal;
        expense: Prisma.Decimal;
        transactionCount: number;
      }
    >();
    for (let date = startDate; date <= endDate; date = addDateKey(date, 1)) {
      days.set(date, {
        income: new Prisma.Decimal(0),
        expense: new Prisma.Decimal(0),
        transactionCount: 0,
      });
    }

    const transactions = await this.prisma.transaction.findMany({
      where: this.buildTransactionWhere(userId, options),
      select: {
        type: true,
        amount: true,
        transactionDate: true,
      },
    });

    for (const transaction of transactions) {
      const date = getJakartaDateKey(transaction.transactionDate);
      const day = days.get(date);
      if (!day) {
        continue;
      }

      if (transaction.type === 'INCOME') {
        day.income = day.income.plus(transaction.amount);
      } else {
        day.expense = day.expense.plus(transaction.amount);
      }
      day.transactionCount += 1;
    }

    return [...days.entries()].map(([date, totals]) => ({
      date,
      income: totals.income.toString(),
      expense: totals.expense.toString(),
      netCashFlow: totals.income.minus(totals.expense).toString(),
      transactionCount: totals.transactionCount,
    }));
  }

  async getPaginatedTransactions(
    userId: string,
    options: ReportQueryOptions = {},
  ): Promise<PaginatedReportTransactions> {
    const page = options.page ?? REPORT_DEFAULT_PAGE;
    const limit = options.limit ?? REPORT_DEFAULT_LIMIT;
    const skip = (page - 1) * limit;

    const where = {
      userId,
      deletedAt: null,
      status: 'ACTIVE' as const,
      currency: 'IDR',

      type:
        options.type === 'INCOME' || options.type === 'EXPENSE'
          ? options.type
          : {
              in: ['INCOME', 'EXPENSE'] as ('INCOME' | 'EXPENSE')[],
            },

      ...(options.accountId
        ? {
            accountId: options.accountId,
          }
        : {}),

      ...(options.categoryId
        ? {
            categoryId: options.categoryId,
          }
        : {}),

      ...(options.startDate || options.endDate
        ? {
            transactionDate: {
              ...(options.startDate
                ? {
                    gte: options.startDate,
                  }
                : {}),

              ...(options.endDate
                ? {
                    lte: options.endDate,
                  }
                : {}),
            },
          }
        : {}),
    };

    const [transactions, total] = await Promise.all([
      this.prisma.transaction.findMany({
        where,
        orderBy: [
          {
            transactionDate: 'desc',
          },
          {
            createdAt: 'desc',
          },
          {
            id: 'desc',
          },
        ],
        skip,
        take: limit,
        select: {
          id: true,
          accountId: true,
          categoryId: true,
          type: true,
          amount: true,
          currency: true,
          description: true,
          transactionDate: true,
          source: true,
        },
      }),

      this.prisma.transaction.count({
        where,
      }),
    ]);

    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    return {
      data: transactions.map((transaction) => ({
        id: transaction.id,
        accountId: transaction.accountId,
        categoryId: transaction.categoryId,
        type: transaction.type as 'INCOME' | 'EXPENSE',
        amount: transaction.amount.toString(),
        currency: transaction.currency,
        description: transaction.description,
        transactionDate: transaction.transactionDate,
        source: transaction.source,
      })),

      meta: {
        page,
        limit,
        total,
        totalPages,
        hasNextPage: totalPages > 0 && page < totalPages,
        hasPreviousPage: page > 1 && totalPages > 0,
      },
    };
  }

  async getExportTransactions(
    userId: string,
    options: ReportQueryOptions = {},
  ): Promise<ReportTransactionItem[]> {
    const where = this.buildTransactionWhere(userId, options);

    const transactions = await this.prisma.transaction.findMany({
      where,
      orderBy: [
        {
          transactionDate: 'desc',
        },
        {
          createdAt: 'desc',
        },
        {
          id: 'desc',
        },
      ],
      select: {
        id: true,
        accountId: true,
        categoryId: true,
        type: true,
        amount: true,
        currency: true,
        description: true,
        transactionDate: true,
        source: true,
      },
    });

    return transactions.map((transaction) =>
      this.mapTransaction({
        ...transaction,
        type: transaction.type as 'INCOME' | 'EXPENSE',
      }),
    );
  }

  private buildTransactionWhere(
    userId: string,
    options: ReportQueryOptions = {},
  ) {
    return {
      userId,
      deletedAt: null,
      status: 'ACTIVE' as const,
      currency: 'IDR',
      type: options.type
        ? options.type
        : {
            in: ['INCOME', 'EXPENSE'] as ('INCOME' | 'EXPENSE')[],
          },

      ...(options.accountId
        ? {
            accountId: options.accountId,
          }
        : {}),

      ...(options.categoryId
        ? {
            categoryId: options.categoryId,
          }
        : {}),

      ...(options.startDate || options.endDate
        ? {
            transactionDate: {
              ...(options.startDate
                ? {
                    gte: options.startDate,
                  }
                : {}),

              ...(options.endDate
                ? {
                    lte: options.endDate,
                  }
                : {}),
            },
          }
        : {}),
    };
  }

  private mapTransaction(transaction: {
    id: string;
    accountId: string;
    categoryId: string | null;
    type: 'INCOME' | 'EXPENSE';
    amount: {
      toString(): string;
    };
    currency: string;
    description: string | null;
    transactionDate: Date;
    source: string;
  }): ReportTransactionItem {
    return {
      id: transaction.id,
      accountId: transaction.accountId,
      categoryId: transaction.categoryId,
      type: transaction.type,
      amount: transaction.amount.toString(),
      currency: transaction.currency,
      description: transaction.description,
      transactionDate: transaction.transactionDate,
      source: transaction.source,
    };
  }
}

const JAKARTA_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function getJakartaDateKey(date: Date): string {
  const parts = JAKARTA_DATE_FORMATTER.formatToParts(date);
  const values = new Map(parts.map((part) => [part.type, part.value]));

  return `${values.get('year')}-${values.get('month')}-${values.get('day')}`;
}

function addDateKey(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const nextDate = new Date(Date.UTC(year, month - 1, day + days));

  return nextDate.toISOString().slice(0, 10);
}
