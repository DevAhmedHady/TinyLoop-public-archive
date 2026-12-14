namespace App;

public static class Pager
{
    /// <summary>Number of pages needed for totalItems at pageSize per page.</summary>
    public static int TotalPages(int totalItems, int pageSize) => totalItems / pageSize;
}
