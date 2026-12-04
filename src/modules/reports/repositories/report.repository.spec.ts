import { ReportRepository } from './report.repository';

import { DashboardService } from '../../dashboard/dashboard.service';

import { PrismaService } from '../../../database/prisma/prisma.service';

describe('ReportRepository', () => {
  let repository: ReportRepository;

  let dashboardService: {
    getDashboardAggregation: jest.Mock;
  };

  let prisma: {
    transaction: {
      findMany: jest.Mock;
      count: jest.Mock;
      groupBy: jest.Mock;
    };
    category: { findMany: jest.Mock };
    account: { findMany: jest.Mock };
  };

  beforeEach(() => {
    dashboardService = {
      getDashboardAggregation: jest.fn(),
    };

    prisma = {
      transaction: {
        findMany: jest.fn(),
        count: jest.fn(),
        groupBy: jest.fn(),
      },
      category: { findMany: jest.fn() },
      account: { findMany: jest.fn() },
    };

    repository = new ReportRepository(
      dashboardService as unknown as DashboardService,
      prisma as unknown as PrismaService,
    );
  });

  describe('getFinancialReportData', () => {
    it('should retrieve financial report data from dashboard service', async () => {
      const aggregation = {
        currency: 'IDR',
      };

      dashboardService.getDashboardAggregation.mockResolvedValue(aggregation);

      const options = {
        startDate: new Date('2026-01-01T00:00:00.000Z'),
        endDate: new Date('2026-09-30T23:59:59.999Z'),
      };

      const result = await repository.getFinancialReportData('user-1', options);

      expect(dashboardService.getDashboardAggregation).toHaveBeenCalledWith(
        'user-1',
        options,
      );

      expect(result).toEqual(aggregation);
    });
  });

  describe('getCategoryAccountFlows', () => {
    it('should return actual category-to-account totals for the selected filters', async () => {
      const startDate = new Date('2026-01-01T00:00:00.000Z');
      const endDate = new Date('2026-01-31T23:59:59.999Z');
      prisma.transaction.groupBy.mockResolvedValue([
        {
          categoryId: 'category-1',
          accountId: 'account-1',
          type: 'EXPENSE',
          _sum: { amount: { toString: () => '150000' } },
          _count: { _all: 2 },
        },
        {
          categoryId: null,
          accountId: 'account-2',
          type: 'INCOME',
          _sum: { amount: { toString: () => '500000' } },
          _count: { _all: 1 },
        },
      ]);
      prisma.category.findMany.mockResolvedValue([
        { id: 'category-1', name: 'Makanan' },
      ]);
      prisma.account.findMany.mockResolvedValue([
        { id: 'account-1', name: 'Tunai' },
        { id: 'account-2', name: 'Bank' },
      ]);

      const result = await repository.getCategoryAccountFlows('user-1', {
        startDate,
        endDate,
        type: 'EXPENSE',
      });

      expect(prisma.transaction.groupBy).toHaveBeenCalledWith({
        by: ['categoryId', 'accountId', 'type'],
        where: {
          userId: 'user-1',
          deletedAt: null,
          status: 'ACTIVE',
          currency: 'IDR',
          type: 'EXPENSE',
          transactionDate: { gte: startDate, lte: endDate },
        },
        _sum: { amount: true },
        _count: { _all: true },
        orderBy: { _sum: { amount: 'desc' } },
      });
      expect(result).toEqual([
        {
          categoryId: 'category-1',
          categoryName: 'Makanan',
          accountId: 'account-1',
          accountName: 'Tunai',
          type: 'EXPENSE',
          totalAmount: '150000',
          transactionCount: 2,
        },
        {
          categoryId: null,
          categoryName: 'Tanpa kategori',
          accountId: 'account-2',
          accountName: 'Bank',
          type: 'INCOME',
          totalAmount: '500000',
          transactionCount: 1,
        },
      ]);
    });

    it('should skip label lookups when there are no matching transactions', async () => {
      prisma.transaction.groupBy.mockResolvedValue([]);

      await expect(
        repository.getCategoryAccountFlows('user-1'),
      ).resolves.toEqual([]);
      expect(prisma.category.findMany).not.toHaveBeenCalled();
      expect(prisma.account.findMany).not.toHaveBeenCalled();
    });
  });

  describe('getDailyFinancialTrend', () => {
    it('should aggregate each Jakarta calendar day and preserve empty dates', async () => {
      const startDate = new Date('2026-02-28T17:00:00.000Z');
      const endDate = new Date('2026-03-03T16:59:59.999Z');
      prisma.transaction.findMany.mockResolvedValue([
        {
          type: 'INCOME',
          amount: '100.25',
          transactionDate: new Date('2026-02-28T18:00:00.000Z'),
        },
        {
          type: 'EXPENSE',
          amount: '30',
          transactionDate: new Date('2026-03-02T18:00:00.000Z'),
        },
      ]);

      const result = await repository.getDailyFinancialTrend('user-1', {
        startDate,
        endDate,
        type: undefined,
      });

      expect(prisma.transaction.findMany).toHaveBeenCalledWith({
        where: {
          userId: 'user-1',
          deletedAt: null,
          status: 'ACTIVE',
          currency: 'IDR',
          type: { in: ['INCOME', 'EXPENSE'] },
          transactionDate: { gte: startDate, lte: endDate },
        },
        select: {
          type: true,
          amount: true,
          transactionDate: true,
        },
      });
      expect(result).toEqual([
        {
          date: '2026-03-01',
          income: '100.25',
          expense: '0',
          netCashFlow: '100.25',
          transactionCount: 1,
        },
        {
          date: '2026-03-02',
          income: '0',
          expense: '0',
          netCashFlow: '0',
          transactionCount: 0,
        },
        {
          date: '2026-03-03',
          income: '0',
          expense: '30',
          netCashFlow: '-30',
          transactionCount: 1,
        },
      ]);
    });
  });

  describe('getPaginatedTransactions', () => {
    it('should return the first page using default pagination', async () => {
      const transactionDate = new Date('2026-09-30T10:00:00.000Z');

      prisma.transaction.findMany.mockResolvedValue([
        {
          id: 'transaction-1',
          accountId: 'account-1',
          categoryId: 'category-1',
          type: 'EXPENSE',
          amount: '150000',
          currency: 'IDR',
          description: 'Lunch',
          transactionDate,
          source: 'MANUAL',
        },
      ]);

      prisma.transaction.count.mockResolvedValue(21);

      const result = await repository.getPaginatedTransactions('user-1');

      expect(prisma.transaction.findMany).toHaveBeenCalledWith({
        where: {
          userId: 'user-1',
          deletedAt: null,
          status: 'ACTIVE',
          currency: 'IDR',
          type: {
            in: ['INCOME', 'EXPENSE'],
          },
        },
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
        skip: 0,
        take: 20,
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

      expect(prisma.transaction.count).toHaveBeenCalledWith({
        where: {
          userId: 'user-1',
          deletedAt: null,
          status: 'ACTIVE',
          currency: 'IDR',
          type: {
            in: ['INCOME', 'EXPENSE'],
          },
        },
      });

      expect(result.meta).toEqual({
        page: 1,
        limit: 20,
        total: 21,
        totalPages: 2,
        hasNextPage: true,
        hasPreviousPage: false,
      });

      expect(result.data).toEqual([
        {
          id: 'transaction-1',
          accountId: 'account-1',
          categoryId: 'category-1',
          type: 'EXPENSE',
          amount: '150000',
          currency: 'IDR',
          description: 'Lunch',
          transactionDate,
          source: 'MANUAL',
        },
      ]);
    });

    it('should calculate skip correctly for later pages', async () => {
      prisma.transaction.findMany.mockResolvedValue([]);

      prisma.transaction.count.mockResolvedValue(45);

      const result = await repository.getPaginatedTransactions('user-1', {
        page: 3,
        limit: 10,
      });

      expect(prisma.transaction.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 20,
          take: 10,
        }),
      );

      expect(result.meta).toEqual({
        page: 3,
        limit: 10,
        total: 45,
        totalPages: 5,
        hasNextPage: true,
        hasPreviousPage: true,
      });
    });

    it('should apply all report filters', async () => {
      prisma.transaction.findMany.mockResolvedValue([]);

      prisma.transaction.count.mockResolvedValue(5);

      const options = {
        startDate: new Date('2026-01-01T00:00:00.000Z'),
        endDate: new Date('2026-09-30T23:59:59.999Z'),
        type: 'EXPENSE' as const,
        accountId: 'account-1',
        categoryId: 'category-1',
        page: 2,
        limit: 10,
      };

      await repository.getPaginatedTransactions('user-1', options);

      expect(prisma.transaction.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: 'user-1',
            deletedAt: null,
            status: 'ACTIVE',
            currency: 'IDR',
            type: 'EXPENSE',
            accountId: 'account-1',
            categoryId: 'category-1',
            transactionDate: {
              gte: options.startDate,
              lte: options.endDate,
            },
          },
          skip: 10,
          take: 10,
        }),
      );
    });

    it('should return empty pagination metadata when there are no transactions', async () => {
      prisma.transaction.findMany.mockResolvedValue([]);

      prisma.transaction.count.mockResolvedValue(0);

      const result = await repository.getPaginatedTransactions('user-1', {
        page: 1,
        limit: 20,
      });

      expect(result).toEqual({
        data: [],
        meta: {
          page: 1,
          limit: 20,
          total: 0,
          totalPages: 0,
          hasNextPage: false,
          hasPreviousPage: false,
        },
      });
    });

    it('should mark the last page correctly', async () => {
      prisma.transaction.findMany.mockResolvedValue([]);

      prisma.transaction.count.mockResolvedValue(21);

      const result = await repository.getPaginatedTransactions('user-1', {
        page: 2,
        limit: 20,
      });

      expect(result.meta).toEqual({
        page: 2,
        limit: 20,
        total: 21,
        totalPages: 2,
        hasNextPage: false,
        hasPreviousPage: true,
      });
    });
  });

  describe('getExportTransactions', () => {
    it('should retrieve all filtered transactions without pagination', async () => {
      const transactionDate = new Date('2026-09-30T10:00:00.000Z');

      prisma.transaction.findMany.mockResolvedValue([
        {
          id: 'transaction-1',
          accountId: 'account-1',
          categoryId: 'category-1',
          type: 'EXPENSE',
          amount: '150000',
          currency: 'IDR',
          description: 'Lunch',
          transactionDate,
          source: 'MANUAL',
        },
        {
          id: 'transaction-2',
          accountId: 'account-1',
          categoryId: 'category-2',
          type: 'INCOME',
          amount: '5000000',
          currency: 'IDR',
          description: 'Salary',
          transactionDate,
          source: 'MANUAL',
        },
      ]);

      const result = await repository.getExportTransactions('user-1', {
        startDate: new Date('2026-01-01T00:00:00.000Z'),
        endDate: new Date('2026-09-30T23:59:59.999Z'),
        accountId: 'account-1',
      });

      expect(prisma.transaction.findMany).toHaveBeenCalledWith({
        where: {
          userId: 'user-1',
          deletedAt: null,
          status: 'ACTIVE',
          currency: 'IDR',
          type: {
            in: ['INCOME', 'EXPENSE'],
          },
          accountId: 'account-1',
          transactionDate: {
            gte: new Date('2026-01-01T00:00:00.000Z'),
            lte: new Date('2026-09-30T23:59:59.999Z'),
          },
        },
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

      expect(result).toHaveLength(2);

      expect(result[0]).toEqual({
        id: 'transaction-1',
        accountId: 'account-1',
        categoryId: 'category-1',
        type: 'EXPENSE',
        amount: '150000',
        currency: 'IDR',
        description: 'Lunch',
        transactionDate,
        source: 'MANUAL',
      });
    });

    it('should ignore pagination options during export', async () => {
      prisma.transaction.findMany.mockResolvedValue([]);

      await repository.getExportTransactions('user-1', {
        page: 99,
        limit: 1,
      });

      expect(prisma.transaction.findMany).toHaveBeenCalledWith(
        expect.not.objectContaining({
          skip: expect.anything(),
          take: expect.anything(),
        }),
      );
    });
  });
});
