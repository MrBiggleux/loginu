namespace Loginu.Profiler.Tests;

/// <summary>Plans d'exécution : PostgreSQL (JSON), SQL Server (XML), Oracle (PLAN_TABLE).</summary>
public sealed class SqlExplainTests
{
    [Fact]
    public void Lit_un_plan_postgresql_reel()
    {
        const string json = """
            [{"Plan":{"Node Type":"Sort","Total Cost":477.42,"Plan Rows":52,"Actual Rows":51,"Actual Loops":1,"Actual Total Time":6.8,"Sort Key":["(count(*)) DESC"],"Sort Method":"quicksort","Sort Space Type":"Memory",
              "Plans":[{"Node Type":"Aggregate","Strategy":"Hashed","Total Cost":475.8,"Plan Rows":52,"Actual Rows":51,"Actual Loops":1,"Actual Total Time":6.7,"Group Key":["orders.customer"],
                "Plans":[{"Node Type":"Nested Loop","Join Type":"Inner","Total Cost":420,"Plan Rows":10,"Actual Rows":3,"Actual Loops":4,"Actual Total Time":1.5,
                  "Plans":[{"Node Type":"Index Scan","Relation Name":"orders","Schema":"public","Index Name":"orders_pkey","Alias":"o","Index Cond":"(id = 5)","Total Cost":8.3,"Plan Rows":1,"Rows Removed by Filter":12,"Sort Space Type":"Disk"}]}]}]},
              "Planning Time":0.45,"Execution Time":6.9}]
            """;
        var plan = SqlExplain.ParsePostgres(json);
        Assert.Equal(0.45, plan.PlanningMs);
        Assert.Equal(6.9, plan.ExecutionMs);
        Assert.Equal(["Sort", "HashAggregate", "Nested Loop", "Index Scan"], plan.Nodes.Select(n => n.Operation));
        Assert.Equal([null, 0, 1, 2], plan.Nodes.Select(n => n.Parent));
        var loop = plan.Nodes[2];
        // Lignes et temps par boucle : ramenés au total.
        Assert.Equal(12, loop.ActualRows);
        Assert.Equal(6, loop.ActualMs);
        var scan = plan.Nodes[3];
        Assert.Equal("public.orders (orders_pkey) AS o", scan.Object);
        Assert.Equal("Index Cond: (id = 5)", scan.Detail);
        Assert.Equal("12", scan.Extra["Rows Removed by Filter"]);
        Assert.Contains("Sort spilled to disk", scan.Warnings);
        Assert.Equal("Sort Key: (count(*)) DESC", plan.Nodes[0].Detail);
    }

    [Fact]
    public void Lit_un_plan_sql_server_avec_statistiques()
    {
        const string xml = """
            <ShowPlanXML xmlns="http://schemas.microsoft.com/sqlserver/2004/07/showplan" Version="1.564">
              <BatchSequence><Batch><Statements>
                <StmtSimple StatementText="SELECT ...">
                  <QueryPlan>
                    <MissingIndexes><MissingIndexGroup Impact="87.5"><MissingIndex Database="[shop]" Schema="[dbo]" Table="[Orders]"><ColumnGroup Usage="EQUALITY"><Column Name="[CustomerId]"/></ColumnGroup></MissingIndex></MissingIndexGroup></MissingIndexes>
                    <QueryTimeStats CpuTime="12" ElapsedTime="15"/>
                    <RelOp NodeId="0" PhysicalOp="Hash Match" LogicalOp="Inner Join" EstimateRows="120" EstimateIO="0" EstimateCPU="0.02" EstimatedTotalSubtreeCost="1.25">
                      <Warnings NoJoinPredicate="false"><SpillToTempDb SpillLevel="1"/></Warnings>
                      <RunTimeInformation><RunTimeCountersPerThread Thread="0" ActualRows="118" ActualExecutions="1" ActualElapsedms="14"/></RunTimeInformation>
                      <Hash>
                        <ProbeResidual><ScalarOperator ScalarString="[o].[CustomerId]=[c].[Id]"/></ProbeResidual>
                        <RelOp NodeId="1" PhysicalOp="Clustered Index Scan" LogicalOp="Clustered Index Scan" EstimateRows="5000" EstimatedTotalSubtreeCost="0.9">
                          <RunTimeInformation><RunTimeCountersPerThread Thread="0" ActualRows="5000" ActualExecutions="1" ActualElapsedms="9" ActualLogicalReads="210"/></RunTimeInformation>
                          <IndexScan><Object Database="[shop]" Schema="[dbo]" Table="[Orders]" Index="[PK_Orders]" Alias="[o]"/>
                            <Predicate><ScalarOperator ScalarString="[o].[Total]&gt;(50)"/></Predicate></IndexScan>
                        </RelOp>
                        <RelOp NodeId="2" PhysicalOp="Index Seek" LogicalOp="Index Seek" EstimateRows="1" EstimateRewinds="4" EstimatedTotalSubtreeCost="0.01">
                          <IndexScan><Object Schema="[dbo]" Table="[Customers]" Index="[IX_Customers]"/></IndexScan>
                        </RelOp>
                      </Hash>
                    </RelOp>
                  </QueryPlan>
                </StmtSimple>
              </Statements></Batch></BatchSequence>
            </ShowPlanXML>
            """;
        var plan = SqlExplain.ParseSqlServer(xml);
        Assert.Equal(15, plan.ExecutionMs);
        Assert.Single(plan.Warnings);
        Assert.Contains("dbo.Orders (CustomerId)", plan.Warnings[0], StringComparison.Ordinal);
        Assert.Equal(["Hash Match (Inner Join)", "Clustered Index Scan", "Index Seek"], plan.Nodes.Select(n => n.Operation));
        Assert.Equal([null, 0, 0], plan.Nodes.Select(n => n.Parent));
        var join = plan.Nodes[0];
        Assert.Equal("", join.Object);
        Assert.Equal("ProbeResidual: [o].[CustomerId]=[c].[Id]", join.Detail);
        Assert.Equal((118.0, 14.0), (join.ActualRows!.Value, join.ActualMs!.Value));
        Assert.Contains("SpillToTempDb", join.Warnings);
        var scan = plan.Nodes[1];
        Assert.Equal("dbo.Orders (PK_Orders)", scan.Object);
        Assert.Equal("Predicate: [o].[Total]>(50)", scan.Detail);
        Assert.Equal("210", scan.Extra["Logical reads"]);
        // Estimation par exécution : rejouée 1 + 4 fois.
        Assert.Equal(5, plan.Nodes[2].EstimatedRows);
        Assert.Null(plan.Nodes[2].ActualRows);
    }

    [Fact]
    public void Construit_un_plan_oracle_et_ajoute_le_hint_de_statistiques()
    {
        var plan = SqlExplain.BuildOracle(
            [
                new(1, 0, "TABLE ACCESS", "FULL", "APP.ORDERS", 68, 9476, 284280, "", "\"TOTAL\">50"),
                new(0, null, "SELECT STATEMENT", "", "", 70, 52, null, "", ""),
            ],
            "Plan hash value: 1234");
        Assert.Equal(["SELECT STATEMENT", "TABLE ACCESS FULL"], plan.Nodes.Select(n => n.Operation));
        Assert.Equal("filter: \"TOTAL\">50", plan.Nodes[1].Detail);
        Assert.Equal("text", plan.RawFormat);
        Assert.Equal("  select /*+ gather_plan_statistics */ * from t", SqlRunner.GatherStatistics("  select * from t"));
        Assert.Equal("BEGIN x; END;", SqlRunner.GatherStatistics("BEGIN x; END;"));
    }
}
